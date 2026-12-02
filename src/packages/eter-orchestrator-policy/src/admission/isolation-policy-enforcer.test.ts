import { describe, expect, it } from 'vitest'
import { decideIsolation, IsolationPolicyEnforcer } from './isolation-policy-enforcer'
import type { ActiveDispatch, IsolationDispatchRequest } from './isolation-policy-enforcer'

function makeRequest(overrides: Partial<IsolationDispatchRequest> = {}): IsolationDispatchRequest {
  return {
    dispatchId: 'd-target',
    role: 'implementer',
    readOnly: false,
    requestedPlacement: 'current',
    workspaceIsGitRepo: true,
    parallel: false,
    ...overrides
  }
}

describe('decideIsolation', () => {
  it('allows read-only dispatches regardless of active writers or workspace kind', () => {
    const active: ActiveDispatch[] = [
      { dispatchId: 'd-writer-1', readOnly: false, placement: 'current' }
    ]

    const scoutDecision = decideIsolation(
      makeRequest({
        role: 'scout',
        readOnly: true,
        requestedPlacement: 'current',
        workspaceIsGitRepo: false,
        parallel: true
      }),
      active
    )
    expect(scoutDecision).toEqual({ kind: 'allow', placement: 'current', reason: 'read_only' })

    const reviewerDecision = decideIsolation(
      makeRequest({
        role: 'reviewer',
        readOnly: true,
        requestedPlacement: 'wt-review-1',
        workspaceIsGitRepo: true,
        parallel: false
      }),
      active
    )
    expect(reviewerDecision).toEqual({
      kind: 'allow',
      placement: 'wt-review-1',
      reason: 'read_only'
    })
  })

  it('allows writable dispatches whose requested placement is not current', () => {
    const active: ActiveDispatch[] = [
      { dispatchId: 'd-writer-1', readOnly: false, placement: 'current' }
    ]

    const childDecision = decideIsolation(
      makeRequest({
        requestedPlacement: 'new-child',
        workspaceIsGitRepo: false,
        parallel: true
      }),
      active
    )
    expect(childDecision).toEqual({
      kind: 'allow',
      placement: 'new-child',
      reason: 'already_isolated'
    })

    const explicitDecision = decideIsolation(
      makeRequest({
        requestedPlacement: 'wt-feature-auth',
        workspaceIsGitRepo: true,
        parallel: true
      }),
      active
    )
    expect(explicitDecision).toEqual({
      kind: 'allow',
      placement: 'wt-feature-auth',
      reason: 'already_isolated'
    })
  })

  it('ignores read-only, isolated, and self-id active dispatches when finding blockers', () => {
    const nonBlockingActive: ActiveDispatch[] = [
      { dispatchId: 'd-scout', readOnly: true, placement: 'current' },
      { dispatchId: 'd-isolated-child', readOnly: false, placement: 'new-child' },
      { dispatchId: 'd-isolated-wt', readOnly: false, placement: 'wt-other' },
      { dispatchId: 'd-target', readOnly: false, placement: 'current' }
    ]

    const gitDecision = decideIsolation(
      makeRequest({ dispatchId: 'd-target', workspaceIsGitRepo: true, parallel: false }),
      nonBlockingActive
    )
    expect(gitDecision).toEqual({ kind: 'allow', placement: 'current', reason: 'sole_writer' })

    const folderDecision = decideIsolation(
      makeRequest({ dispatchId: 'd-target', workspaceIsGitRepo: false, parallel: false }),
      nonBlockingActive
    )
    expect(folderDecision).toEqual({ kind: 'allow', placement: 'current', reason: 'sole_writer' })
  })

  it('promotes concurrent writers in a git repo to new-child', () => {
    const active: ActiveDispatch[] = [
      { dispatchId: 'd-writer-1', readOnly: false, placement: 'current' }
    ]

    const sequentialDecision = decideIsolation(
      makeRequest({ workspaceIsGitRepo: true, parallel: false }),
      active
    )
    expect(sequentialDecision).toEqual({
      kind: 'promote',
      placement: 'new-child',
      requestedPlacement: 'current',
      reason: 'concurrent_writer_in_git_repo'
    })

    const parallelDecision = decideIsolation(
      makeRequest({ workspaceIsGitRepo: true, parallel: true }),
      active
    )
    expect(parallelDecision).toEqual({
      kind: 'promote',
      placement: 'new-child',
      requestedPlacement: 'current',
      reason: 'concurrent_writer_in_git_repo'
    })
  })

  it('promotes parallel writers in a git repo when no other writer is active yet', () => {
    const active: ActiveDispatch[] = [
      { dispatchId: 'd-scout', readOnly: true, placement: 'current' }
    ]

    const decision = decideIsolation(
      makeRequest({ workspaceIsGitRepo: true, parallel: true }),
      active
    )
    expect(decision).toEqual({
      kind: 'promote',
      placement: 'new-child',
      requestedPlacement: 'current',
      reason: 'parallel_writer_in_git_repo'
    })
  })

  it('allows sole sequential writer in a git repo', () => {
    const request = makeRequest({ workspaceIsGitRepo: true, parallel: false })
    const decision = decideIsolation(request, [])
    expect(decision).toEqual({ kind: 'allow', placement: 'current', reason: 'sole_writer' })
  })

  it('refuses concurrent writers in a folder workspace with sorted blocking ids', () => {
    const active: ActiveDispatch[] = [
      { dispatchId: 'd-writer-b', readOnly: false, placement: 'current' },
      { dispatchId: 'd-scout', readOnly: true, placement: 'current' },
      { dispatchId: 'd-target', readOnly: false, placement: 'current' },
      { dispatchId: 'd-isolated', readOnly: false, placement: 'wt-1' },
      { dispatchId: 'd-writer-a', readOnly: false, placement: 'current' }
    ]

    const decision = decideIsolation(
      makeRequest({ dispatchId: 'd-target', workspaceIsGitRepo: false, parallel: true }),
      active
    )
    expect(decision).toEqual({
      kind: 'refuse',
      reason: 'concurrent_write_in_folder_workspace',
      blockingDispatchIds: ['d-writer-a', 'd-writer-b'],
      instruction:
        'Folder workspaces cannot isolate concurrent writers. Re-dispatch d-target after d-writer-a, d-writer-b finishes (sequential dependency).'
    })
  })

  it('allows sole writer in a folder workspace even when parallel is true', () => {
    const active: ActiveDispatch[] = [
      { dispatchId: 'd-scout', readOnly: true, placement: 'current' }
    ]

    const decision = decideIsolation(
      makeRequest({ workspaceIsGitRepo: false, parallel: true }),
      active
    )
    expect(decision).toEqual({ kind: 'allow', placement: 'current', reason: 'sole_writer' })
  })
})

describe('IsolationPolicyEnforcer', () => {
  it('delegates evaluate to decideIsolation without mutating active dispatches', () => {
    const enforcer = new IsolationPolicyEnforcer()
    const active: ActiveDispatch[] = [
      { dispatchId: 'd-writer-2', readOnly: false, placement: 'current' },
      { dispatchId: 'd-writer-1', readOnly: false, placement: 'current' }
    ]
    const snapshot = active.map((entry) => ({ ...entry }))

    const refuseDecision = enforcer.evaluate(
      makeRequest({ dispatchId: 'd-next', workspaceIsGitRepo: false, parallel: false }),
      active
    )
    expect(refuseDecision).toEqual({
      kind: 'refuse',
      reason: 'concurrent_write_in_folder_workspace',
      blockingDispatchIds: ['d-writer-1', 'd-writer-2'],
      instruction:
        'Folder workspaces cannot isolate concurrent writers. Re-dispatch d-next after d-writer-1, d-writer-2 finishes (sequential dependency).'
    })

    const promoteDecision = enforcer.evaluate(
      makeRequest({ dispatchId: 'd-next', workspaceIsGitRepo: true, parallel: false }),
      active
    )
    expect(promoteDecision).toEqual({
      kind: 'promote',
      placement: 'new-child',
      requestedPlacement: 'current',
      reason: 'concurrent_writer_in_git_repo'
    })

    expect(active).toEqual(snapshot)
  })
})
