import type { BillingMode } from '../db/telemetry-types'
import { uncachedTokenTotal } from './usage-normalizer'
import type { NormalizedUsage } from './usage-normalizer'

export type RunBudgetPolicy = {
  maxWorkerCalls?: number
  maxConcurrentWorkers?: number
  maxWallSeconds?: number
  maxUncachedTokens?: number
  maxApiCostUsd?: number
  askBeforePaidApi?: boolean
}

export type RunBudgetState = {
  workerCallsStarted: number
  activeWorkers: number
  runStartedAtMs: number
  uncachedTokensUsed: number
  apiCostUsdUsed: number
}

export type DispatchBudgetRequest = {
  provider: string
  billingMode: BillingMode
  nowMs: number
  paidApiApproval?: 'allow_once' | null
}

export type BudgetLimit =
  | 'max_worker_calls'
  | 'max_concurrent_workers'
  | 'max_wall_seconds'
  | 'max_uncached_tokens'
  | 'max_api_cost_usd'

export type BudgetDecision =
  | { kind: 'allow'; claudeMaxBudgetUsd: number | null }
  | { kind: 'deny'; limit: BudgetLimit; used: number; max: number }
  | { kind: 'require_approval'; reason: 'paid_api'; approval: 'allow_once' }

function computeClaudeMaxBudgetUsd(
  policy: RunBudgetPolicy,
  state: RunBudgetState,
  request: DispatchBudgetRequest
): number | null {
  if (
    request.provider !== 'claude' ||
    request.billingMode !== 'api' ||
    policy.maxApiCostUsd === undefined ||
    !Number.isFinite(policy.maxApiCostUsd)
  ) {
    return null
  }
  const remainingUsd = Math.max(0, policy.maxApiCostUsd - state.apiCostUsdUsed)
  const remainingCalls =
    policy.maxWorkerCalls !== undefined && Number.isFinite(policy.maxWorkerCalls)
      ? Math.max(1, policy.maxWorkerCalls - state.workerCallsStarted)
      : 1
  return Math.floor((remainingUsd / remainingCalls) * 100) / 100
}

export function evaluateDispatchBudget(
  policy: RunBudgetPolicy,
  state: RunBudgetState,
  request: DispatchBudgetRequest
): BudgetDecision {
  if (policy.maxWorkerCalls !== undefined && state.workerCallsStarted >= policy.maxWorkerCalls) {
    return {
      kind: 'deny',
      limit: 'max_worker_calls',
      used: state.workerCallsStarted,
      max: policy.maxWorkerCalls
    }
  }

  if (
    policy.maxConcurrentWorkers !== undefined &&
    state.activeWorkers >= policy.maxConcurrentWorkers
  ) {
    return {
      kind: 'deny',
      limit: 'max_concurrent_workers',
      used: state.activeWorkers,
      max: policy.maxConcurrentWorkers
    }
  }

  if (policy.maxWallSeconds !== undefined) {
    const wallSeconds = Math.max(0, (request.nowMs - state.runStartedAtMs) / 1000)
    if (wallSeconds >= policy.maxWallSeconds) {
      return {
        kind: 'deny',
        limit: 'max_wall_seconds',
        used: wallSeconds,
        max: policy.maxWallSeconds
      }
    }
  }

  if (
    policy.maxUncachedTokens !== undefined &&
    state.uncachedTokensUsed >= policy.maxUncachedTokens
  ) {
    return {
      kind: 'deny',
      limit: 'max_uncached_tokens',
      used: state.uncachedTokensUsed,
      max: policy.maxUncachedTokens
    }
  }

  if (policy.maxApiCostUsd !== undefined && state.apiCostUsdUsed >= policy.maxApiCostUsd) {
    return {
      kind: 'deny',
      limit: 'max_api_cost_usd',
      used: state.apiCostUsdUsed,
      max: policy.maxApiCostUsd
    }
  }

  if (
    request.billingMode === 'api' &&
    policy.askBeforePaidApi === true &&
    request.paidApiApproval !== 'allow_once'
  ) {
    return {
      kind: 'require_approval',
      reason: 'paid_api',
      approval: 'allow_once'
    }
  }

  return {
    kind: 'allow',
    claudeMaxBudgetUsd: computeClaudeMaxBudgetUsd(policy, state, request)
  }
}

export class BudgetEnforcer {
  private readonly policy: RunBudgetPolicy
  private readonly internalState: RunBudgetState

  constructor(policy: RunBudgetPolicy, runStartedAtMs: number) {
    this.policy = { ...policy }
    this.internalState = {
      workerCallsStarted: 0,
      activeWorkers: 0,
      runStartedAtMs,
      uncachedTokensUsed: 0,
      apiCostUsdUsed: 0
    }
  }

  get state(): RunBudgetState {
    return { ...this.internalState }
  }

  admit(request: DispatchBudgetRequest): BudgetDecision {
    return evaluateDispatchBudget(this.policy, this.internalState, request)
  }

  recordStart(): void {
    this.internalState.workerCallsStarted += 1
    this.internalState.activeWorkers += 1
  }

  recordFinish(usage: NormalizedUsage, billingMode: BillingMode): void {
    this.internalState.activeWorkers = Math.max(0, this.internalState.activeWorkers - 1)
    this.internalState.uncachedTokensUsed += uncachedTokenTotal(usage)
    const cost = usage.reportedCostUsd
    // Why: Claude reports cost on subscriptions too; only API billing spends the API budget.
    if (billingMode === 'api' && cost !== null && Number.isFinite(cost) && cost > 0) {
      this.internalState.apiCostUsdUsed += cost
    }
  }
}
