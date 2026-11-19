import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { redactSensitiveJson, redactSensitiveText } from '../security/redact-secrets'
import {
  findIntegrationByRun,
  insertCheckExecution,
  insertReviewVerdict,
  insertReworkEvent,
  listCheckExecutionsForDispatch,
  listReviewVerdictsForDispatch,
  listReworkEventsForRun,
  queryCategoryFirstPassStats,
  upsertIntegrationRecord
} from './eter-policy-telemetry-repo'
import { applyV1InitialTelemetryMigration } from './migrations/v1-initial-telemetry'
import { mapConsumptionRow, mapDispatchRow, mapPlanRow, mapRunRow } from './row-mappers'
import type {
  CategoryFirstPassStats,
  EterCheckExecutionRecord,
  EterConsumptionLedgerRecord,
  EterDispatchDecisionRecord,
  EterIntegrationRecord,
  EterPlanRecord,
  EterReviewVerdictRecord,
  EterReworkEventRecord,
  EterRunMetaRecord
} from './telemetry-types'

/** Dedicated governance and telemetry database (`eter-policy.db`), separate from Orca's `orchestration.db`. */
export class EterPolicyDb {
  readonly db: DatabaseSync

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL')
    }
    this.db.exec(
      'PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA temp_store = MEMORY;'
    )
    applyV1InitialTelemetryMigration(this.db)
  }

  getSchemaVersion(): number {
    const row = this.db.prepare('SELECT MAX(version) AS version FROM eter_schema_migrations').get()
    return row && typeof row.version === 'number' ? row.version : 0
  }

  getJournalMode(): string {
    const row = this.db.prepare('PRAGMA journal_mode').get()
    return row && typeof row.journal_mode === 'string' ? row.journal_mode : 'unknown'
  }

  runInTransaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // Preserve original failure.
      }
      throw error
    }
  }

  upsertRunMeta(record: EterRunMetaRecord): void {
    this.db
      .prepare(
        `INSERT INTO eter_runs_meta (
          run_id, workspace_id, is_git_repo, triage_regime, triage_reason_json,
          approval_mode, profile, budget_policy_json, started_at, finished_at, final_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET
          triage_regime = excluded.triage_regime,
          triage_reason_json = excluded.triage_reason_json,
          approval_mode = excluded.approval_mode,
          profile = excluded.profile,
          budget_policy_json = excluded.budget_policy_json,
          finished_at = excluded.finished_at,
          final_status = excluded.final_status`
      )
      .run(
        record.runId,
        record.workspaceId,
        record.isGitRepo ? 1 : 0,
        record.triageRegime,
        redactSensitiveJson(record.triageReasonJson),
        record.approvalMode,
        record.profile,
        redactSensitiveJson(record.budgetPolicyJson) ?? '{}',
        record.startedAt,
        record.finishedAt,
        record.finalStatus ? redactSensitiveText(record.finalStatus) : null
      )
  }

  getRunMeta(runId: string): EterRunMetaRecord | null {
    const row = this.db.prepare('SELECT * FROM eter_runs_meta WHERE run_id = ?').get(runId)
    return row ? mapRunRow(row) : null
  }

  recordPlan(record: EterPlanRecord): void {
    this.db
      .prepare(
        `INSERT INTO eter_plans (
          plan_id, run_id, revision_number, submitted_by_agent, submitted_by_model,
          raw_plan_json, dag_validation_ok, dag_errors_json, user_approved, user_edits_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(plan_id) DO UPDATE SET
          user_approved = excluded.user_approved,
          user_edits_json = excluded.user_edits_json`
      )
      .run(
        record.planId,
        record.runId,
        record.revisionNumber,
        record.submittedByAgent,
        record.submittedByModel,
        redactSensitiveJson(record.rawPlanJson) ?? '{}',
        record.dagValidationOk ? 1 : 0,
        redactSensitiveJson(record.dagErrorsJson),
        record.userApproved ? 1 : 0,
        redactSensitiveJson(record.userEditsJson),
        record.createdAt
      )
  }

  listPlansForRun(runId: string): EterPlanRecord[] {
    return this.db
      .prepare('SELECT * FROM eter_plans WHERE run_id = ? ORDER BY revision_number ASC')
      .all(runId)
      .map((row) => mapPlanRow(row))
  }

  recordDispatchDecision(record: EterDispatchDecisionRecord): void {
    this.db
      .prepare(
        `INSERT INTO eter_dispatch_decisions (
          dispatch_id, run_id, task_id, role, was_skill_bypassed, task_category, complexity,
          risk_level, files_declared_count, requested_agent, requested_model,
          recommended_agent, recommended_model, recommendation_rationale,
          recommendation_accepted, recommendation_override_reason,
          selected_agent, selected_model, selected_effort, billing_mode, routing_step_matched,
          routing_reason_json, live_quota_pct_at_start, worktree_mode, mcps_suppressed_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.dispatchId,
        record.runId,
        record.taskId,
        record.role,
        record.wasSkillBypassed ? 1 : 0,
        record.taskCategory,
        record.complexity,
        record.riskLevel,
        record.filesDeclaredCount,
        record.requestedAgent,
        record.requestedModel,
        record.recommendedAgent,
        record.recommendedModel,
        record.recommendationRationale ? redactSensitiveText(record.recommendationRationale) : null,
        record.recommendationAccepted === null ? null : record.recommendationAccepted ? 1 : 0,
        record.recommendationOverrideReason
          ? redactSensitiveText(record.recommendationOverrideReason)
          : null,
        record.selectedAgent,
        record.selectedModel,
        record.selectedEffort,
        record.billingMode,
        record.routingStepMatched,
        redactSensitiveJson(record.routingReasonJson) ?? '{}',
        record.liveQuotaPctAtStart,
        record.worktreeMode,
        redactSensitiveJson(record.mcpsSuppressedJson),
        record.createdAt
      )
  }

  getDispatchDecision(dispatchId: string): EterDispatchDecisionRecord | null {
    const row = this.db
      .prepare('SELECT * FROM eter_dispatch_decisions WHERE dispatch_id = ?')
      .get(dispatchId)
    return row ? mapDispatchRow(row) : null
  }

  upsertConsumptionLedger(record: EterConsumptionLedgerRecord): void {
    this.db
      .prepare(
        `INSERT INTO eter_consumption_ledger (
          dispatch_id, provider, model, observability_level, uncached_input_tokens,
          cached_read_tokens, cache_write_tokens, output_tokens, reported_cost_usd,
          table_estimated_cost_usd, quota_window_key, quota_delta_pct, cold_start_ms,
          wall_duration_ms, turns_count, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(dispatch_id) DO UPDATE SET
          observability_level = excluded.observability_level,
          uncached_input_tokens = excluded.uncached_input_tokens,
          cached_read_tokens = excluded.cached_read_tokens,
          cache_write_tokens = excluded.cache_write_tokens,
          output_tokens = excluded.output_tokens,
          reported_cost_usd = excluded.reported_cost_usd,
          table_estimated_cost_usd = excluded.table_estimated_cost_usd,
          quota_window_key = excluded.quota_window_key,
          quota_delta_pct = excluded.quota_delta_pct,
          cold_start_ms = excluded.cold_start_ms,
          wall_duration_ms = excluded.wall_duration_ms,
          turns_count = excluded.turns_count,
          updated_at = excluded.updated_at`
      )
      .run(
        record.dispatchId,
        record.provider,
        record.model,
        record.observabilityLevel,
        record.uncachedInputTokens,
        record.cachedReadTokens,
        record.cacheWriteTokens,
        record.outputTokens,
        record.reportedCostUsd,
        record.tableEstimatedCostUsd,
        record.quotaWindowKey,
        record.quotaDeltaPct,
        record.coldStartMs,
        record.wallDurationMs,
        record.turnsCount,
        record.updatedAt
      )
  }

  getConsumptionLedger(dispatchId: string): EterConsumptionLedgerRecord | null {
    const row = this.db
      .prepare('SELECT * FROM eter_consumption_ledger WHERE dispatch_id = ?')
      .get(dispatchId)
    return row ? mapConsumptionRow(row) : null
  }

  recordCheckExecution(record: EterCheckExecutionRecord): void {
    insertCheckExecution(this.db, record)
  }

  listCheckExecutions(dispatchId: string): EterCheckExecutionRecord[] {
    return listCheckExecutionsForDispatch(this.db, dispatchId)
  }

  recordReviewVerdict(record: EterReviewVerdictRecord): void {
    insertReviewVerdict(this.db, record)
  }

  listReviewVerdicts(targetDispatchId: string): EterReviewVerdictRecord[] {
    return listReviewVerdictsForDispatch(this.db, targetDispatchId)
  }

  recordReworkEvent(record: EterReworkEventRecord): void {
    insertReworkEvent(this.db, record)
  }

  listReworkEvents(runId: string): EterReworkEventRecord[] {
    return listReworkEventsForRun(this.db, runId)
  }

  upsertIntegration(record: EterIntegrationRecord): void {
    upsertIntegrationRecord(this.db, record)
  }

  getIntegrationForRun(runId: string): EterIntegrationRecord | null {
    return findIntegrationByRun(this.db, runId)
  }

  getCategoryFirstPassStats(
    category: string,
    agent: string,
    model: string | null
  ): CategoryFirstPassStats {
    return queryCategoryFirstPassStats(this.db, category, agent, model)
  }

  close(): void {
    this.db.close()
  }
}
