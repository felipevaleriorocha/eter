import { describe, expect, it } from 'vitest'
import {
  buildContainmentPlan,
  isUnsafeWorkerArg,
  stripUnsafeWorkerArgs
} from './cli-containment-flags'

describe('stripUnsafeWorkerArgs', () => {
  it('strips yolo, dangerously-*, full-access, approval-mode=yolo and bypassPermissions', () => {
    const input = [
      '--model',
      'claude-sonnet-4-6',
      '--dangerously-skip-permissions',
      '--dangerously-bypass-approvals-and-sandbox',
      '--dangerously-custom-future-flag',
      '--allow-dangerously-skip-permissions',
      '--yolo',
      '--approval-mode=yolo',
      '--approval-mode',
      'yolo',
      '--sandbox',
      'danger-full-access',
      '--sandbox=full-access',
      '-s',
      'full-access',
      '-c',
      'sandbox_mode=danger-full-access',
      '-c',
      'approval_policy=never',
      '--permission-mode',
      'bypassPermissions',
      '--permission-mode=bypassPermissions',
      'bypassPermissions',
      '--full-auto',
      '--always-approve',
      '--auto-approve=true',
      '--verbose'
    ]
    const snapshot = [...input]

    const result = stripUnsafeWorkerArgs(input)

    expect(input).toEqual(snapshot)
    expect(result.argv).toEqual(['--model', 'claude-sonnet-4-6', '--verbose'])
    expect(result.removed).toEqual([
      '--dangerously-skip-permissions',
      '--dangerously-bypass-approvals-and-sandbox',
      '--dangerously-custom-future-flag',
      '--allow-dangerously-skip-permissions',
      '--yolo',
      '--approval-mode=yolo',
      '--approval-mode',
      'yolo',
      '--sandbox',
      'danger-full-access',
      '--sandbox=full-access',
      '-s',
      'full-access',
      '-c',
      'sandbox_mode=danger-full-access',
      '-c',
      'approval_policy=never',
      '--permission-mode',
      'bypassPermissions',
      '--permission-mode=bypassPermissions',
      'bypassPermissions',
      '--full-auto',
      '--always-approve',
      '--auto-approve=true'
    ])
  })

  it('keeps safe sandbox/permission args and preserves prompt tokens after --', () => {
    const input = [
      '--sandbox',
      'read-only',
      '--permission-mode',
      'plan',
      '-a',
      'on-request',
      '-c',
      'mcp_servers={}',
      '--auto-approve',
      'false',
      '--',
      'explain why --yolo and --dangerously-skip-permissions are blocked'
    ]

    const result = stripUnsafeWorkerArgs(input)

    expect(result.argv).toEqual(input)
    expect(result.removed).toEqual([])
  })
})

describe('buildContainmentPlan', () => {
  it('builds Claude permission_hooks plan for read-only and write roles', () => {
    const readOnly = buildContainmentPlan({ provider: 'claude', role: 'read-only' })
    expect(readOnly.containment).toBe('permission_hooks')
    expect(readOnly.addArgs).toEqual([
      '--permission-mode',
      'plan',
      '--disallowedTools',
      'Agent,Task',
      '--strict-mcp-config'
    ])
    expect(readOnly.stripArgs('--dangerously-skip-permissions')).toBe(true)
    expect(readOnly.stripArgs('--permission-mode', 'plan')).toBe(false)

    const write = buildContainmentPlan({ provider: 'claude', role: 'write' })
    expect(write.containment).toBe('permission_hooks')
    expect(write.addArgs).toEqual([
      '--permission-mode',
      'acceptEdits',
      '--disallowedTools',
      'Agent,Task',
      '--strict-mcp-config'
    ])

    const writeWithMcp = buildContainmentPlan({
      provider: 'claude',
      role: 'write',
      requestedMcpServers: ['linear']
    })
    expect(writeWithMcp.addArgs).toEqual([
      '--permission-mode',
      'acceptEdits',
      '--disallowedTools',
      'Agent,Task'
    ])
    expect(writeWithMcp.limits.some((limit) => limit.includes('linear'))).toBe(true)
  })

  it('builds Codex native_sandbox plan for read-only and write roles', () => {
    const readOnly = buildContainmentPlan({ provider: 'codex', role: 'read-only' })
    expect(readOnly.containment).toBe('native_sandbox')
    expect(readOnly.addArgs).toEqual([
      '--sandbox',
      'read-only',
      '--disable',
      'multi_agent',
      '-c',
      'mcp_servers={}'
    ])

    const write = buildContainmentPlan({ provider: 'codex', role: 'write' })
    expect(write.containment).toBe('native_sandbox')
    expect(write.addArgs).toEqual([
      '--sandbox',
      'workspace-write',
      '--disable',
      'multi_agent',
      '-c',
      'mcp_servers={}'
    ])

    const writeWithMcp = buildContainmentPlan({
      provider: 'codex',
      role: 'write',
      requestedMcpServers: ['context7']
    })
    expect(writeWithMcp.addArgs).toEqual([
      '--sandbox',
      'workspace-write',
      '--disable',
      'multi_agent'
    ])
  })

  it('classifies ACP agents under permission_hooks without full-access flags', () => {
    const acpReadOnly = buildContainmentPlan({ provider: 'acp', role: 'read-only' })
    expect(acpReadOnly.containment).toBe('permission_hooks')
    expect(acpReadOnly.addArgs).toEqual([])
    expect(acpReadOnly.limits.some((limit) => limit.includes('full-access'))).toBe(true)

    const verifiedAcpOpencode = buildContainmentPlan({
      provider: 'opencode',
      role: 'write',
      verifiedCapabilities: ['acp_permission_requests']
    })
    expect(verifiedAcpOpencode.containment).toBe('permission_hooks')
    expect(verifiedAcpOpencode.addArgs).toEqual([])
  })

  it('classifies unknown and unverified CLIs as untrusted with no added flags', () => {
    const agyPlan = buildContainmentPlan({
      provider: 'agy',
      role: 'read-only',
      cliVersion: '1.5.2'
    })
    expect(agyPlan.containment).toBe('untrusted_cli_containment')
    expect(agyPlan.addArgs).toEqual([])
    expect(agyPlan.limits.length).toBeGreaterThan(0)
    expect(agyPlan.limits[0]).toContain('agy (1.5.2)')

    const opencodePlan = buildContainmentPlan({ provider: 'opencode', role: 'write' })
    expect(opencodePlan.containment).toBe('untrusted_cli_containment')
    expect(opencodePlan.addArgs).toEqual([])
    expect(opencodePlan.limits.length).toBeGreaterThan(0)

    const unknownPlan = buildContainmentPlan({
      provider: 'unknown-cli',
      role: 'read-only',
      verifiedCapabilities: ['sandbox_mode', 'permission_mode']
    })
    expect(unknownPlan.containment).toBe('untrusted_cli_containment')
    expect(unknownPlan.addArgs).toEqual([])
  })

  it('emits flags only for capabilities present in verifiedCapabilities', () => {
    const partialClaude = buildContainmentPlan({
      provider: 'claude',
      role: 'read-only',
      verifiedCapabilities: ['--permission-mode']
    })
    expect(partialClaude.containment).toBe('permission_hooks')
    expect(partialClaude.addArgs).toEqual(['--permission-mode', 'plan'])
    expect(partialClaude.limits.some((limit) => limit.includes('--disallowedTools'))).toBe(true)
    expect(partialClaude.limits.some((limit) => limit.includes('--strict-mcp-config'))).toBe(true)

    const unverifiedClaude = buildContainmentPlan({
      provider: 'claude',
      role: 'write',
      verifiedCapabilities: []
    })
    expect(unverifiedClaude.containment).toBe('untrusted_cli_containment')
    expect(unverifiedClaude.addArgs).toEqual([])

    const unverifiedCodexSandbox = buildContainmentPlan({
      provider: 'codex',
      role: 'write',
      verifiedCapabilities: new Set(['disable_multi_agent'])
    })
    expect(unverifiedCodexSandbox.containment).toBe('untrusted_cli_containment')
    expect(unverifiedCodexSandbox.addArgs).toEqual(['--disable', 'multi_agent'])
    expect(isUnsafeWorkerArg('--sandbox', 'danger-full-access')).toBe(true)
    expect(isUnsafeWorkerArg('--sandbox', 'workspace-write')).toBe(false)
  })
})
