import type { WorkerRole } from '../db/telemetry-types'

export type IsolationDispatchRequest = {
  dispatchId: string
  role: WorkerRole
  readOnly: boolean
  requestedPlacement: string
  workspaceIsGitRepo: boolean
  parallel: boolean
}

export type ActiveDispatch = { dispatchId: string; readOnly: boolean; placement: string }

export type IsolationDecision =
  | { kind: 'allow'; placement: string; reason: 'read_only' | 'already_isolated' | 'sole_writer' }
  | {
      kind: 'promote'
      placement: 'new-child'
      requestedPlacement: string
      reason: 'concurrent_writer_in_git_repo' | 'parallel_writer_in_git_repo'
    }
  | {
      kind: 'refuse'
      reason: 'concurrent_write_in_folder_workspace'
      blockingDispatchIds: string[]
      instruction: string
    }

const CURRENT_PLACEMENT = 'current'

function buildFolderWorkspaceInstruction(
  dispatchId: string,
  blockingDispatchIds: readonly string[]
): string {
  const blockers = blockingDispatchIds.join(', ')
  return [
    'Folder workspaces cannot isolate concurrent writers.',
    `Re-dispatch ${dispatchId} after ${blockers} finishes (sequential dependency).`
  ].join(' ')
}

/** Decides whether a worker dispatch can run in place, must be promoted, or must be refused. */
export function decideIsolation(
  request: IsolationDispatchRequest,
  active: readonly ActiveDispatch[]
): IsolationDecision {
  if (request.readOnly) {
    return { kind: 'allow', placement: request.requestedPlacement, reason: 'read_only' }
  }

  if (request.requestedPlacement !== CURRENT_PLACEMENT) {
    return { kind: 'allow', placement: request.requestedPlacement, reason: 'already_isolated' }
  }

  const blockingSet = new Set<string>()
  for (const entry of active) {
    if (
      !entry.readOnly &&
      entry.placement === CURRENT_PLACEMENT &&
      entry.dispatchId !== request.dispatchId
    ) {
      blockingSet.add(entry.dispatchId)
    }
  }
  const blockingDispatchIds = [...blockingSet].sort()

  if (request.workspaceIsGitRepo) {
    if (blockingDispatchIds.length > 0) {
      return {
        kind: 'promote',
        placement: 'new-child',
        requestedPlacement: request.requestedPlacement,
        reason: 'concurrent_writer_in_git_repo'
      }
    }
    if (request.parallel) {
      return {
        kind: 'promote',
        placement: 'new-child',
        requestedPlacement: request.requestedPlacement,
        reason: 'parallel_writer_in_git_repo'
      }
    }
    return { kind: 'allow', placement: request.requestedPlacement, reason: 'sole_writer' }
  }

  if (blockingDispatchIds.length > 0) {
    return {
      kind: 'refuse',
      reason: 'concurrent_write_in_folder_workspace',
      blockingDispatchIds,
      instruction: buildFolderWorkspaceInstruction(request.dispatchId, blockingDispatchIds)
    }
  }

  return { kind: 'allow', placement: request.requestedPlacement, reason: 'sole_writer' }
}

export class IsolationPolicyEnforcer {
  evaluate(
    request: IsolationDispatchRequest,
    active: readonly ActiveDispatch[]
  ): IsolationDecision {
    return decideIsolation(request, active)
  }
}
