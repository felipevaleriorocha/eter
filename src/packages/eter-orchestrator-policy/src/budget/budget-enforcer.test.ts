import { describe, expect, it } from 'vitest'
import { BudgetEnforcer, evaluateDispatchBudget } from './budget-enforcer'
import type { DispatchBudgetRequest, RunBudgetState } from './budget-enforcer'
import { normalizeUsage } from './usage-normalizer'

function makeState(overrides: Partial<RunBudgetState> = {}): RunBudgetState {
  return {
    workerCallsStarted: 0,
    activeWorkers: 0,
    runStartedAtMs: 1000,
    uncachedTokensUsed: 0,
    apiCostUsdUsed: 0,
    ...overrides
  }
}

describe('BudgetEnforcer', () => {
  it('blocks the third dispatch after two recordStart calls when maxWorkerCalls is 2', () => {
    const enforcer = new BudgetEnforcer({ maxWorkerCalls: 2 }, 1000)
    const request: DispatchBudgetRequest = {
      provider: 'codex',
      billingMode: 'subscription',
      nowMs: 1500
    }

    expect(enforcer.admit(request)).toEqual({ kind: 'allow', claudeMaxBudgetUsd: null })
    expect(enforcer.state.workerCallsStarted).toBe(0)
    expect(enforcer.state.activeWorkers).toBe(0)

    enforcer.recordStart()
    expect(enforcer.admit(request)).toEqual({ kind: 'allow', claudeMaxBudgetUsd: null })

    enforcer.recordStart()
    expect(enforcer.state.workerCallsStarted).toBe(2)
    expect(enforcer.state.activeWorkers).toBe(2)

    expect(enforcer.admit(request)).toEqual({
      kind: 'deny',
      limit: 'max_worker_calls',
      used: 2,
      max: 2
    })
  })

  it('keeps subscription-reported Claude cost out of the API budget', () => {
    const enforcer = new BudgetEnforcer({ maxApiCostUsd: 1 }, 0)
    enforcer.recordStart()
    enforcer.recordFinish(
      normalizeUsage({
        provider: 'claude',
        inputTokens: 10,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
        outputTokens: 10,
        reportedCostUsd: 0.75
      }),
      'subscription'
    )
    expect(enforcer.state.apiCostUsdUsed).toBe(0)
  })

  it('tracks activeWorkers, uncached tokens and cost across recordStart and recordFinish', () => {
    const enforcer = new BudgetEnforcer(
      { maxConcurrentWorkers: 1, maxUncachedTokens: 1000, maxApiCostUsd: 0.5 },
      1000
    )
    const req: DispatchBudgetRequest = {
      provider: 'claude',
      billingMode: 'api',
      nowMs: 2000
    }

    enforcer.recordStart()
    expect(enforcer.admit(req)).toEqual({
      kind: 'deny',
      limit: 'max_concurrent_workers',
      used: 1,
      max: 1
    })

    enforcer.recordFinish(
      normalizeUsage({
        provider: 'claude',
        inputTokens: 200,
        cacheReadInputTokens: 5000,
        cacheCreationInputTokens: 300,
        outputTokens: 100,
        reportedCostUsd: 0.2
      }),
      'api'
    )
    expect(enforcer.state).toEqual({
      workerCallsStarted: 1,
      activeWorkers: 0,
      runStartedAtMs: 1000,
      uncachedTokensUsed: 600,
      apiCostUsdUsed: 0.2
    })
    expect(enforcer.admit(req)).toEqual({ kind: 'allow', claudeMaxBudgetUsd: 0.3 })

    enforcer.recordFinish(
      normalizeUsage({
        provider: 'codex',
        inputTokens: 1000,
        cachedInputTokens: 700,
        outputTokens: 100
      }),
      'subscription'
    )
    expect(enforcer.state.activeWorkers).toBe(0)
    expect(enforcer.state.uncachedTokensUsed).toBe(1000)
    expect(enforcer.admit(req)).toEqual({
      kind: 'deny',
      limit: 'max_uncached_tokens',
      used: 1000,
      max: 1000
    })
  })
})

describe('evaluateDispatchBudget', () => {
  it('enforces paid API approval gate and allows once approved', () => {
    const policy = { askBeforePaidApi: true, maxApiCostUsd: 5 }
    const state = makeState()

    expect(
      evaluateDispatchBudget(policy, state, {
        provider: 'claude',
        billingMode: 'api',
        nowMs: 2000
      })
    ).toEqual({
      kind: 'require_approval',
      reason: 'paid_api',
      approval: 'allow_once'
    })

    expect(
      evaluateDispatchBudget(policy, state, {
        provider: 'claude',
        billingMode: 'api',
        nowMs: 2000,
        paidApiApproval: null
      })
    ).toEqual({
      kind: 'require_approval',
      reason: 'paid_api',
      approval: 'allow_once'
    })

    expect(
      evaluateDispatchBudget(policy, state, {
        provider: 'claude',
        billingMode: 'api',
        nowMs: 2000,
        paidApiApproval: 'allow_once'
      })
    ).toEqual({ kind: 'allow', claudeMaxBudgetUsd: 5 })

    expect(
      evaluateDispatchBudget(policy, state, {
        provider: 'claude',
        billingMode: 'subscription',
        nowMs: 2000
      })
    ).toEqual({ kind: 'allow', claudeMaxBudgetUsd: null })
  })

  it('computes Claude API budget slice floored to cents and returns null otherwise', () => {
    const policy = { maxApiCostUsd: 10, maxWorkerCalls: 3 }

    expect(
      evaluateDispatchBudget(policy, makeState({ workerCallsStarted: 0, apiCostUsdUsed: 0 }), {
        provider: 'claude',
        billingMode: 'api',
        nowMs: 2000
      })
    ).toEqual({ kind: 'allow', claudeMaxBudgetUsd: 3.33 })

    expect(
      evaluateDispatchBudget(policy, makeState({ workerCallsStarted: 1, apiCostUsdUsed: 3.33 }), {
        provider: 'claude',
        billingMode: 'api',
        nowMs: 2000
      })
    ).toEqual({ kind: 'allow', claudeMaxBudgetUsd: 3.33 })

    expect(
      evaluateDispatchBudget(policy, makeState({ workerCallsStarted: 2, apiCostUsdUsed: 6.66 }), {
        provider: 'claude',
        billingMode: 'api',
        nowMs: 2000
      })
    ).toEqual({ kind: 'allow', claudeMaxBudgetUsd: 3.34 })

    expect(
      evaluateDispatchBudget({ maxApiCostUsd: 5 }, makeState({ apiCostUsdUsed: 1.234 }), {
        provider: 'claude',
        billingMode: 'api',
        nowMs: 2000
      })
    ).toEqual({ kind: 'allow', claudeMaxBudgetUsd: 3.76 })

    expect(
      evaluateDispatchBudget(policy, makeState(), {
        provider: 'codex',
        billingMode: 'api',
        nowMs: 2000
      })
    ).toEqual({ kind: 'allow', claudeMaxBudgetUsd: null })

    expect(
      evaluateDispatchBudget({ maxWorkerCalls: 3 }, makeState(), {
        provider: 'claude',
        billingMode: 'api',
        nowMs: 2000
      })
    ).toEqual({ kind: 'allow', claudeMaxBudgetUsd: null })
  })

  it('evaluates wall seconds, token, cost limits and check precedence in spec order', () => {
    expect(
      evaluateDispatchBudget({ maxWallSeconds: 60 }, makeState({ runStartedAtMs: 10_000 }), {
        provider: 'codex',
        billingMode: 'subscription',
        nowMs: 70_000
      })
    ).toEqual({ kind: 'deny', limit: 'max_wall_seconds', used: 60, max: 60 })

    const apiPolicy = { maxApiCostUsd: 2.5, askBeforePaidApi: true }
    expect(
      evaluateDispatchBudget(apiPolicy, makeState({ apiCostUsdUsed: 2.5 }), {
        provider: 'claude',
        billingMode: 'api',
        nowMs: 2000
      })
    ).toEqual({ kind: 'deny', limit: 'max_api_cost_usd', used: 2.5, max: 2.5 })

    expect(
      evaluateDispatchBudget(
        {
          maxWorkerCalls: 1,
          maxConcurrentWorkers: 1,
          maxWallSeconds: 10,
          maxUncachedTokens: 100,
          maxApiCostUsd: 1,
          askBeforePaidApi: true
        },
        makeState({
          workerCallsStarted: 1,
          activeWorkers: 1,
          runStartedAtMs: 0,
          uncachedTokensUsed: 500,
          apiCostUsdUsed: 5
        }),
        { provider: 'claude', billingMode: 'api', nowMs: 20_000 }
      )
    ).toEqual({ kind: 'deny', limit: 'max_worker_calls', used: 1, max: 1 })
  })
})
