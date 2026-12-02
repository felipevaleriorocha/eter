export type WorkerContainmentRole = 'read-only' | 'write'
export type ContainmentLevel = 'native_sandbox' | 'permission_hooks' | 'untrusted_cli_containment'
export type CliContainmentCapability =
  | 'permission_mode'
  | 'disallowed_tools'
  | 'strict_mcp_config'
  | 'sandbox_mode'
  | 'disable_multi_agent'
  | 'mcp_servers_config'
  | 'acp_permission_requests'

export type StripUnsafeWorkerArgsResult = { argv: string[]; removed: string[] }
export type StripArgPredicate = (arg: string, nextArg?: string) => boolean

export type BuildContainmentPlanInput = {
  provider: string
  role: WorkerContainmentRole
  requestedMcpServers?: readonly string[]
  cliVersion?: string
  verifiedCapabilities?: readonly string[] | ReadonlySet<string>
}

export type ContainmentPlan = {
  stripArgs: StripArgPredicate
  addArgs: string[]
  containment: ContainmentLevel
  limits: string[]
}

type FlagRule = readonly [
  capability: CliContainmentCapability,
  args: (role: WorkerContainmentRole) => readonly string[],
  missingLimit: string,
  skipWhenMcps?: true
]

type ProviderSpec = {
  readonly primary: CliContainmentCapability
  readonly level: ContainmentLevel
  readonly rules: readonly FlagRule[]
  readonly mcpFlagName: string
  readonly activeLimit?: string
  readonly fallbackLimit: string
}

const words = (...groups: string[]): ReadonlySet<string> =>
  new Set(groups.flatMap((group) => group.split(' ')))

const STANDALONE_UNSAFE = words(
  '--yolo --always-approve --trust-all-tools --unrestricted',
  '--full-auto --bypass-permissions --bypasspermissions'
)
const SANDBOX_UNSAFE = words('full-access danger-full-access unrestricted none off disabled bypass')
const APPROVAL_UNSAFE = words('yolo never full-access auto-approve bypass bypasspermissions')
const PERMISSION_UNSAFE = words('bypasspermissions bypass yolo full-access danger-full-access')
const DANGEROUS_FLAG_PREFIX = /^--(?:allow-)?dangerously-/i

const VALUE_FLAG_RULES: readonly [ReadonlySet<string>, (value: string) => boolean][] = [
  [words('-s --sandbox --sandbox-mode --sandbox-policy'), (v) => SANDBOX_UNSAFE.has(clean(v))],
  [words('--approval-mode -a --ask-for-approval'), (v) => APPROVAL_UNSAFE.has(clean(v))],
  [words('--permission-mode --mode'), (v) => PERMISSION_UNSAFE.has(clean(v))],
  [words('-c --config'), isUnsafeCodexConfigValue],
  [words('--respect-workspace-trust'), (v) => clean(v) === 'false']
]

const CAPABILITY_ALIASES: Record<CliContainmentCapability, readonly string[]> = {
  permission_mode: ['permission_mode', '--permission-mode'],
  disallowed_tools: ['disallowed_tools', '--disallowedtools', '--disallowed-tools'],
  strict_mcp_config: ['strict_mcp_config', '--strict-mcp-config'],
  sandbox_mode: ['sandbox_mode', '--sandbox', '-s'],
  disable_multi_agent: ['disable_multi_agent', '--disable', '--disable multi_agent'],
  mcp_servers_config: ['mcp_servers_config', '-c', '--config', 'mcp_servers'],
  acp_permission_requests: ['acp_permission_requests', 'acp']
}

const CLAUDE_SPEC: ProviderSpec = {
  primary: 'permission_mode',
  level: 'permission_hooks',
  mcpFlagName: '--strict-mcp-config',
  activeLimit: 'Claude containment enforces permission mode and hooks, not an OS-level sandbox.',
  fallbackLimit: 'No verified Claude containment flags; external workspace guards are required.',
  rules: [
    [
      'permission_mode',
      (r) => ['--permission-mode', r === 'read-only' ? 'plan' : 'acceptEdits'],
      'Claude --permission-mode capability is unverified; flag omitted.'
    ],
    [
      'disallowed_tools',
      () => ['--disallowedTools', 'Agent,Task'],
      'Claude --disallowedTools is unverified; subagent tools not suppressed.'
    ],
    [
      'strict_mcp_config',
      () => ['--strict-mcp-config'],
      'Claude --strict-mcp-config is unverified; ambient MCPs not blocked.',
      true
    ]
  ]
}

const CODEX_SPEC: ProviderSpec = {
  primary: 'sandbox_mode',
  level: 'native_sandbox',
  mcpFlagName: 'empty mcp_servers',
  fallbackLimit: 'Codex native sandbox is unverified; external workspace guards are required.',
  rules: [
    [
      'sandbox_mode',
      (r) => ['--sandbox', r === 'read-only' ? 'read-only' : 'workspace-write'],
      'Codex --sandbox capability is unverified; sandbox mode flag omitted.'
    ],
    [
      'disable_multi_agent',
      () => ['--disable', 'multi_agent'],
      'Codex --disable multi_agent is unverified; subagent spawn not blocked.'
    ],
    [
      'mcp_servers_config',
      () => ['-c', 'mcp_servers={}'],
      'Codex mcp_servers override is unverified; ambient MCPs not cleared.',
      true
    ]
  ]
}

const clean = (v: string): string =>
  v
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')
    .trim()
    .toLowerCase()

function isUnsafeCodexConfigValue(rawValue: string): boolean {
  const sep = rawValue.indexOf('=')
  if (sep === -1) {
    return false
  }
  const key = rawValue.slice(0, sep).trim().toLowerCase()
  const value = clean(rawValue.slice(sep + 1))
  return key === 'approval_policy'
    ? APPROVAL_UNSAFE.has(value)
    : (key === 'sandbox_mode' || key === 'sandbox_policy') && SANDBOX_UNSAFE.has(value)
}

function matchValue(
  inline: string | undefined,
  next: string | undefined,
  isUnsafe: (v: string) => boolean
): 0 | 1 | 2 {
  if (inline !== undefined) {
    return isUnsafe(inline) ? 1 : 0
  }
  return next !== undefined && isUnsafe(next) ? 2 : 0
}

function matchUnsafeWorkerArg(arg: string, nextArg?: string): 0 | 1 | 2 {
  const lower = arg.toLowerCase()
  if (lower === 'bypasspermissions' || DANGEROUS_FLAG_PREFIX.test(arg)) {
    return 1
  }
  const eqIndex = arg.indexOf('=')
  const flag = (eqIndex === -1 ? arg : arg.slice(0, eqIndex)).toLowerCase()
  const inline = eqIndex === -1 ? undefined : arg.slice(eqIndex + 1)
  if (
    STANDALONE_UNSAFE.has(flag) ||
    (inline !== undefined && clean(inline) === 'bypasspermissions')
  ) {
    return 1
  }
  if (flag === '--auto-approve') {
    if (inline === undefined && (nextArg === undefined || nextArg.startsWith('-'))) {
      return 1
    }
    return matchValue(inline, nextArg, (v) => ['true', '1', 'yes'].includes(clean(v)))
  }
  for (const [flags, isUnsafe] of VALUE_FLAG_RULES) {
    if (flags.has(flag)) {
      return matchValue(inline, nextArg, isUnsafe)
    }
  }
  if (eqIndex === -1 && lower.length > 2) {
    const shortVal = clean(lower.slice(2))
    return (lower.startsWith('-s') && SANDBOX_UNSAFE.has(shortVal)) ||
      (lower.startsWith('-a') && APPROVAL_UNSAFE.has(shortVal))
      ? 1
      : 0
  }
  return 0
}

/** Predicate checking whether an argv token (or flag/value pair) weakens worker containment. */
export function isUnsafeWorkerArg(arg: string, nextArg?: string): boolean {
  return matchUnsafeWorkerArg(arg, nextArg) > 0
}

/** Removes unsafe permission/sandbox bypass flags from argv without mutating the input array. */
export function stripUnsafeWorkerArgs(argv: readonly string[]): StripUnsafeWorkerArgsResult {
  const kept: string[] = []
  const removed: string[] = []
  let index = 0
  while (index < argv.length) {
    const token = argv[index]
    // Preserve positional prompt tokens after `--` verbatim.
    if (token === '--') {
      kept.push(...argv.slice(index))
      break
    }
    const consumed = matchUnsafeWorkerArg(token, argv[index + 1])
    if (consumed > 0) {
      removed.push(...argv.slice(index, index + consumed))
      index += consumed
      continue
    }
    kept.push(token)
    index += 1
  }
  return { argv: kept, removed }
}

const hasCapability = (
  capability: CliContainmentCapability,
  verified: ReadonlySet<string> | null,
  defaults: readonly CliContainmentCapability[]
): boolean =>
  verified === null
    ? defaults.includes(capability)
    : CAPABILITY_ALIASES[capability].some((alias) => verified.has(alias))

function buildSpecPlan(
  spec: ProviderSpec,
  role: WorkerContainmentRole,
  requestedMcps: readonly string[],
  verified: ReadonlySet<string> | null
): ContainmentPlan {
  const defaults = spec.rules.map(([capability]) => capability)
  const addArgs: string[] = []
  const limits: string[] = []
  for (const [capability, args, missingLimit, skipWhenMcps] of spec.rules) {
    if (skipWhenMcps && requestedMcps.length > 0) {
      limits.push(
        `Requested MCPs enabled (${requestedMcps.join(', ')}); ${spec.mcpFlagName} skipped.`
      )
      continue
    }
    if (hasCapability(capability, verified, defaults)) {
      addArgs.push(...args(role))
    } else {
      limits.push(missingLimit)
    }
  }
  const hasPrimary = hasCapability(spec.primary, verified, defaults)
  const tailLimit = hasPrimary ? spec.activeLimit : spec.fallbackLimit
  if (tailLimit) {
    limits.push(tailLimit)
  }
  return {
    stripArgs: isUnsafeWorkerArg,
    addArgs,
    containment: hasPrimary ? spec.level : 'untrusted_cli_containment',
    limits
  }
}

/** Builds provider-aware worker CLI containment flags, emitting only verified capabilities. */
export function buildContainmentPlan(input: BuildContainmentPlanInput): ContainmentPlan {
  const provider = input.provider.trim().toLowerCase()
  const verified =
    input.verifiedCapabilities === undefined
      ? null
      : new Set([...input.verifiedCapabilities].map((c) => c.trim().toLowerCase()).filter(Boolean))
  const requestedMcps = (input.requestedMcpServers ?? []).map((name) => name.trim()).filter(Boolean)

  if (provider === 'claude' || provider === 'claude-code' || provider === 'claude-agent-teams') {
    return buildSpecPlan(CLAUDE_SPEC, input.role, requestedMcps, verified)
  }
  if (provider === 'codex') {
    return buildSpecPlan(CODEX_SPEC, input.role, requestedMcps, verified)
  }
  const isAcp =
    provider === 'acp' ||
    provider.startsWith('acp:') ||
    (verified !== null && hasCapability('acp_permission_requests', verified, []))
  if (isAcp && hasCapability('acp_permission_requests', verified, ['acp_permission_requests'])) {
    return {
      stripArgs: isUnsafeWorkerArg,
      addArgs: [],
      containment: 'permission_hooks',
      limits: [
        'ACP containment mediates runtime permission requests and never grants full-access.',
        'ACP provides no OS-level filesystem sandbox or CLI-flag MCP/subagent suppression.',
        ...(input.role === 'read-only'
          ? ['Read-only ACP workers must deny write/exec permission requests and pass hash checks.']
          : [])
      ]
    }
  }
  const version = input.cliVersion?.trim()
  const label = version ? `${input.provider} (${version})` : input.provider
  return {
    stripArgs: isUnsafeWorkerArg,
    addArgs: [],
    containment: 'untrusted_cli_containment',
    limits: [
      `CLI "${label}" has no verified sandbox or permission-hook flags; no unknown flags added.`,
      'Ambient MCP servers and subagent spawning cannot be suppressed via verified CLI flags.',
      input.role === 'read-only'
        ? 'Read-only guarantee relies on external workspace/hash verification.'
        : 'Write containment relies on worktree isolation and external boundary guards.'
    ]
  }
}
