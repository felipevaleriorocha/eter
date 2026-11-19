import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { EterPolicyDb } from './eter-policy-db'
import { ETER_SCHEMA_VERSION } from './migrations/v1-initial-telemetry'

const tempDirs: string[] = []

function createTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'eter-policy-db-'))
  tempDirs.push(dir)
  return join(dir, 'nested', 'eter-policy.db')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('EterPolicyDb', () => {
  it('initializes WAL mode, schema v1 and reopens idempotently', () => {
    const dbPath = createTempDbPath()
    const db1 = new EterPolicyDb(dbPath)
    expect(db1.getJournalMode().toLowerCase()).toBe('wal')
    expect(db1.getSchemaVersion()).toBe(ETER_SCHEMA_VERSION)
    db1.upsertRunMeta({
      runId: 'run-1',
      workspaceId: 'ws-1',
      isGitRepo: true,
      triageRegime: 'dag',
      triageReasonJson: JSON.stringify({ reasons: ['multi-file'] }),
      approvalMode: 'plan_review',
      profile: 'balanced',
      budgetPolicyJson: JSON.stringify({ maxUsd: 5 }),
      startedAt: '2026-11-18T12:00:00.000Z',
      finishedAt: null,
      finalStatus: null
    })
    db1.close()

    const db2 = new EterPolicyDb(dbPath)
    expect(db2.getSchemaVersion()).toBe(ETER_SCHEMA_VERSION)
    expect(db2.getRunMeta('run-1')?.profile).toBe('balanced')
    db2.close()
  })

  it('enforces foreign keys and rolls back failed transactions', () => {
    const db = new EterPolicyDb(createTempDbPath())
    try {
      expect(() => {
        db.upsertConsumptionLedger({
          dispatchId: 'missing-dispatch',
          provider: 'claude',
          model: 'claude-sonnet-4-6',
          observabilityLevel: 'observed',
          uncachedInputTokens: 100,
          cachedReadTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 50,
          reportedCostUsd: 0.01,
          tableEstimatedCostUsd: null,
          quotaWindowKey: null,
          quotaDeltaPct: null,
          coldStartMs: 120,
          wallDurationMs: 1200,
          turnsCount: 2,
          updatedAt: '2026-11-18T12:00:01.000Z'
        })
      }).toThrow()

      expect(() => {
        db.runInTransaction(() => {
          db.upsertRunMeta({
            runId: 'run-tx',
            workspaceId: 'ws-1',
            isGitRepo: true,
            triageRegime: 'solo',
            triageReasonJson: null,
            approvalMode: 'auto',
            profile: 'savings',
            budgetPolicyJson: '{}',
            startedAt: '2026-11-18T12:00:00.000Z',
            finishedAt: null,
            finalStatus: null
          })
          throw new Error('simulated failure')
        })
      }).toThrow('simulated failure')

      expect(db.getRunMeta('run-tx')).toBeNull()
    } finally {
      db.close()
    }
  })

  it('persists and reads all 8 tables while redacting sensitive tokens before SQLite write', () => {
    const db = new EterPolicyDb(createTempDbPath())
    try {
      const now = '2026-11-18T12:00:00.000Z'
      db.upsertRunMeta({
        runId: 'run-all',
        workspaceId: 'ws-main',
        isGitRepo: true,
        triageRegime: 'dag',
        triageReasonJson: JSON.stringify({ fileCount: 3 }),
        approvalMode: 'plan_review',
        profile: 'max_quality',
        budgetPolicyJson: JSON.stringify({ softUsd: 2 }),
        startedAt: now,
        finishedAt: now,
        finalStatus: 'completed'
      })

      db.recordPlan({
        planId: 'plan-1',
        runId: 'run-all',
        revisionNumber: 1,
        submittedByAgent: 'claude',
        submittedByModel: 'claude-opus-4-7',
        rawPlanJson: JSON.stringify({ apiSecret: 'sk-ant-api03-abcdefghijklmnop' }),
        dagValidationOk: true,
        dagErrorsJson: null,
        userApproved: true,
        userEditsJson: null,
        createdAt: now
      })

      db.recordDispatchDecision({
        dispatchId: 'disp-1',
        runId: 'run-all',
        taskId: 'task-1',
        role: 'implementer',
        wasSkillBypassed: true,
        taskCategory: 'backend',
        complexity: 'high',
        riskLevel: 'medium',
        filesDeclaredCount: 2,
        requestedAgent: null,
        requestedModel: null,
        recommendedAgent: 'codex',
        recommendedModel: 'gpt-5.4',
        recommendationRationale: 'Best for multi-file TypeScript',
        recommendationAccepted: false,
        recommendationOverrideReason: 'Quota conservation',
        selectedAgent: 'claude',
        selectedModel: 'claude-sonnet-4-6',
        selectedEffort: 'high',
        billingMode: 'subscription',
        routingStepMatched: 'quota_arbitrage',
        routingReasonJson: JSON.stringify({ token: 'Bearer super-secret-bearer-token-123' }),
        liveQuotaPctAtStart: 42.5,
        worktreeMode: 'isolated',
        mcpsSuppressedJson: JSON.stringify(['heavy-mcp']),
        createdAt: now
      })

      db.upsertConsumptionLedger({
        dispatchId: 'disp-1',
        provider: 'claude',
        model: 'claude-sonnet-4-6',
        observabilityLevel: 'observed',
        uncachedInputTokens: 1500,
        cachedReadTokens: 800,
        cacheWriteTokens: 200,
        outputTokens: 600,
        reportedCostUsd: 0.042,
        tableEstimatedCostUsd: 0.04,
        quotaWindowKey: 'claude:5h',
        quotaDeltaPct: 1.5,
        coldStartMs: 250,
        wallDurationMs: 4200,
        turnsCount: 4,
        updatedAt: now
      })

      db.recordCheckExecution({
        checkId: 'chk-1',
        dispatchId: 'disp-1',
        attemptNumber: 1,
        commandsJson: JSON.stringify(['pnpm test']),
        exitCode: 1,
        durationMs: 900,
        failureSha256: 'abc123',
        abortedByAntiLoop: false,
        redactedOutputTail: 'Failed with AWS AKIAIOSFODNN7EXAMPLE',
        createdAt: now
      })

      db.recordReviewVerdict({
        reviewId: 'rev-1',
        targetDispatchId: 'disp-1',
        reviewerDispatchId: null,
        reviewerAgent: 'codex',
        reviewerModel: 'gpt-5.4',
        verdict: 'changes_requested',
        validFindingsCount: 1,
        discardedHallucinatedFindingsCount: 0,
        readOnlyHashVerified: true,
        findingsJson: JSON.stringify([{ note: 'Leak ghp_1234567890abcdefghij1234' }]),
        createdAt: now
      })

      db.recordReworkEvent({
        reworkId: 'rw-1',
        runId: 'run-all',
        taskId: 'task-1',
        failedDispatchId: 'disp-1',
        followupDispatchId: null,
        triggerSource: 'check_failure',
        disposition: 'used',
        createdAt: now
      })

      db.upsertIntegration({
        integrationId: 'int-1',
        runId: 'run-all',
        targetWorktreeId: 'wt-target',
        integrationWorktreeId: 'wt-int',
        integrationBranch: 'eter/int/run-all',
        runBaseOid: '000000',
        preStepHeadOid: '111111',
        integratedDispatchesJson: JSON.stringify(['disp-1']),
        conflictFilesJson: null,
        integrationChecksStatus: 'passed',
        status: 'applied',
        updatedAt: now
      })

      const plans = db.listPlansForRun('run-all')
      expect(plans).toHaveLength(1)
      expect(plans[0]?.rawPlanJson).not.toContain('sk-ant-api03')
      expect(plans[0]?.rawPlanJson).toContain('[REDACTED:anthropic_key]')

      const dispatch = db.getDispatchDecision('disp-1')
      expect(dispatch?.recommendedAgent).toBe('codex')
      expect(dispatch?.recommendationAccepted).toBe(false)
      expect(dispatch?.recommendationOverrideReason).toBe('Quota conservation')
      expect(dispatch?.routingReasonJson).not.toContain('super-secret-bearer-token-123')
      expect(dispatch?.routingReasonJson).toContain('[REDACTED:bearer_token]')

      expect(db.getConsumptionLedger('disp-1')?.turnsCount).toBe(4)

      const checks = db.listCheckExecutions('disp-1')
      expect(checks).toHaveLength(1)
      expect(checks[0]?.redactedOutputTail).toBe('Failed with AWS [REDACTED:aws_access_key]')

      const reviews = db.listReviewVerdicts('disp-1')
      expect(reviews).toHaveLength(1)
      expect(reviews[0]?.findingsJson).not.toContain('ghp_')
      expect(reviews[0]?.findingsJson).toContain('[REDACTED:github_token]')

      expect(db.listReworkEvents('run-all')).toHaveLength(1)
      expect(db.getIntegrationForRun('run-all')?.status).toBe('applied')
    } finally {
      db.close()
    }
  })

  it('computes category first-pass success stats accurately', () => {
    const db = new EterPolicyDb(createTempDbPath())
    try {
      const now = '2026-11-18T12:00:00.000Z'
      db.upsertRunMeta({
        runId: 'run-stats',
        workspaceId: 'ws-1',
        isGitRepo: true,
        triageRegime: 'dag',
        triageReasonJson: null,
        approvalMode: 'auto',
        profile: 'balanced',
        budgetPolicyJson: '{}',
        startedAt: now,
        finishedAt: null,
        finalStatus: null
      })

      const makeDispatch = (dispatchId: string, taskId: string): void => {
        db.recordDispatchDecision({
          dispatchId,
          runId: 'run-stats',
          taskId,
          role: 'implementer',
          wasSkillBypassed: true,
          taskCategory: 'ui',
          complexity: 'medium',
          riskLevel: 'low',
          filesDeclaredCount: 1,
          requestedAgent: null,
          requestedModel: null,
          recommendedAgent: null,
          recommendedModel: null,
          recommendationRationale: null,
          recommendationAccepted: null,
          recommendationOverrideReason: null,
          selectedAgent: 'gemini',
          selectedModel: 'gemini-3.1-pro',
          selectedEffort: 'medium',
          billingMode: 'api',
          routingStepMatched: 'tier_profile',
          routingReasonJson: '{}',
          liveQuotaPctAtStart: null,
          worktreeMode: 'isolated',
          mcpsSuppressedJson: null,
          createdAt: now
        })
      }

      // Clean first-pass dispatch
      makeDispatch('d-pass-1', 't-1')
      db.recordCheckExecution({
        checkId: 'c-1',
        dispatchId: 'd-pass-1',
        attemptNumber: 1,
        commandsJson: '[]',
        exitCode: 0,
        durationMs: 100,
        failureSha256: null,
        abortedByAntiLoop: false,
        redactedOutputTail: null,
        createdAt: now
      })

      // Clean dispatch with no checks/rework
      makeDispatch('d-pass-2', 't-2')

      // Failed attempt 1 check
      makeDispatch('d-fail-check', 't-3')
      db.recordCheckExecution({
        checkId: 'c-2',
        dispatchId: 'd-fail-check',
        attemptNumber: 1,
        commandsJson: '[]',
        exitCode: 1,
        durationMs: 100,
        failureSha256: 'sha',
        abortedByAntiLoop: false,
        redactedOutputTail: 'err',
        createdAt: now
      })

      // Had a rework event even without failed attempt 1 check
      makeDispatch('d-fail-rework', 't-4')
      db.recordReworkEvent({
        reworkId: 'rw-fail',
        runId: 'run-stats',
        taskId: 't-4',
        failedDispatchId: 'd-fail-rework',
        followupDispatchId: null,
        triggerSource: 'cross_review',
        disposition: 'partial',
        createdAt: now
      })

      const stats = db.getCategoryFirstPassStats('ui', 'gemini', 'gemini-3.1-pro')
      expect(stats).toEqual({
        sampleCount: 4,
        firstPassSuccessCount: 2,
        firstPassSuccessRate: 0.5
      })

      expect(db.getCategoryFirstPassStats('ui', 'claude', 'claude-sonnet-4-6')).toEqual({
        sampleCount: 0,
        firstPassSuccessCount: 0,
        firstPassSuccessRate: null
      })
    } finally {
      db.close()
    }
  })
})
