import type { DatabaseSync } from 'node:sqlite'
import { redactSensitiveJson, redactSensitiveText } from '../security/redact-secrets'
import {
  INTEGRATION_STATUSES,
  REWORK_DISPOSITIONS,
  REWORK_SOURCES,
  REVIEW_VERDICTS,
  readBool,
  readEnum,
  readNullEnum,
  readNullStr,
  readNum,
  readStr,
  type SqlRow
} from './row-readers'
import type {
  CategoryFirstPassStats,
  EterCheckExecutionRecord,
  EterIntegrationRecord,
  EterReviewVerdictRecord,
  EterReworkEventRecord
} from './telemetry-types'

function mapCheckRow(row: SqlRow): EterCheckExecutionRecord {
  return {
    checkId: readStr(row, 'check_id'),
    dispatchId: readStr(row, 'dispatch_id'),
    attemptNumber: readNum(row, 'attempt_number'),
    commandsJson: readStr(row, 'commands_json'),
    exitCode: readNum(row, 'exit_code'),
    durationMs: readNum(row, 'duration_ms'),
    failureSha256: readNullStr(row, 'failure_sha256'),
    abortedByAntiLoop: readBool(row, 'aborted_by_anti_loop'),
    redactedOutputTail: readNullStr(row, 'redacted_output_tail'),
    createdAt: readStr(row, 'created_at')
  }
}

function mapReviewRow(row: SqlRow): EterReviewVerdictRecord {
  return {
    reviewId: readStr(row, 'review_id'),
    targetDispatchId: readStr(row, 'target_dispatch_id'),
    reviewerDispatchId: readNullStr(row, 'reviewer_dispatch_id'),
    reviewerAgent: readStr(row, 'reviewer_agent'),
    reviewerModel: readNullStr(row, 'reviewer_model'),
    verdict: readEnum(row, 'verdict', REVIEW_VERDICTS),
    validFindingsCount: readNum(row, 'valid_findings_count'),
    discardedHallucinatedFindingsCount: readNum(row, 'discarded_hallucinated_findings_count'),
    readOnlyHashVerified: readBool(row, 'read_only_hash_verified'),
    findingsJson: readStr(row, 'findings_json'),
    createdAt: readStr(row, 'created_at')
  }
}

function mapReworkRow(row: SqlRow): EterReworkEventRecord {
  return {
    reworkId: readStr(row, 'rework_id'),
    runId: readStr(row, 'run_id'),
    taskId: readStr(row, 'task_id'),
    failedDispatchId: readStr(row, 'failed_dispatch_id'),
    followupDispatchId: readNullStr(row, 'followup_dispatch_id'),
    triggerSource: readEnum(row, 'trigger_source', REWORK_SOURCES),
    disposition: readNullEnum(row, 'disposition', REWORK_DISPOSITIONS),
    createdAt: readStr(row, 'created_at')
  }
}

function mapIntegrationRow(row: SqlRow): EterIntegrationRecord {
  return {
    integrationId: readStr(row, 'integration_id'),
    runId: readStr(row, 'run_id'),
    targetWorktreeId: readStr(row, 'target_worktree_id'),
    integrationWorktreeId: readNullStr(row, 'integration_worktree_id'),
    integrationBranch: readStr(row, 'integration_branch'),
    runBaseOid: readStr(row, 'run_base_oid'),
    preStepHeadOid: readNullStr(row, 'pre_step_head_oid'),
    integratedDispatchesJson: readStr(row, 'integrated_dispatches_json'),
    conflictFilesJson: readNullStr(row, 'conflict_files_json'),
    integrationChecksStatus: readNullStr(row, 'integration_checks_status'),
    status: readEnum(row, 'status', INTEGRATION_STATUSES),
    updatedAt: readStr(row, 'updated_at')
  }
}

export function insertCheckExecution(db: DatabaseSync, record: EterCheckExecutionRecord): void {
  const safeCommands = redactSensitiveJson(record.commandsJson) ?? '[]'
  const safeTail =
    record.redactedOutputTail === null ? null : redactSensitiveText(record.redactedOutputTail)
  db.prepare(
    `INSERT INTO eter_check_executions (
      check_id, dispatch_id, attempt_number, commands_json, exit_code, duration_ms,
      failure_sha256, aborted_by_anti_loop, redacted_output_tail, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    record.checkId,
    record.dispatchId,
    record.attemptNumber,
    safeCommands,
    record.exitCode,
    record.durationMs,
    record.failureSha256,
    record.abortedByAntiLoop ? 1 : 0,
    safeTail,
    record.createdAt
  )
}

export function listCheckExecutionsForDispatch(
  db: DatabaseSync,
  dispatchId: string
): EterCheckExecutionRecord[] {
  return db
    .prepare(
      'SELECT * FROM eter_check_executions WHERE dispatch_id = ? ORDER BY attempt_number ASC, created_at ASC'
    )
    .all(dispatchId)
    .map((row) => mapCheckRow(row))
}

export function insertReviewVerdict(db: DatabaseSync, record: EterReviewVerdictRecord): void {
  const safeFindings = redactSensitiveJson(record.findingsJson) ?? '[]'
  db.prepare(
    `INSERT INTO eter_review_verdicts (
      review_id, target_dispatch_id, reviewer_dispatch_id, reviewer_agent, reviewer_model,
      verdict, valid_findings_count, discarded_hallucinated_findings_count,
      read_only_hash_verified, findings_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    record.reviewId,
    record.targetDispatchId,
    record.reviewerDispatchId,
    record.reviewerAgent,
    record.reviewerModel,
    record.verdict,
    record.validFindingsCount,
    record.discardedHallucinatedFindingsCount,
    record.readOnlyHashVerified ? 1 : 0,
    safeFindings,
    record.createdAt
  )
}

export function listReviewVerdictsForDispatch(
  db: DatabaseSync,
  targetDispatchId: string
): EterReviewVerdictRecord[] {
  return db
    .prepare(
      'SELECT * FROM eter_review_verdicts WHERE target_dispatch_id = ? ORDER BY created_at ASC'
    )
    .all(targetDispatchId)
    .map((row) => mapReviewRow(row))
}

export function insertReworkEvent(db: DatabaseSync, record: EterReworkEventRecord): void {
  db.prepare(
    `INSERT INTO eter_rework_events (
      rework_id, run_id, task_id, failed_dispatch_id, followup_dispatch_id,
      trigger_source, disposition, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    record.reworkId,
    record.runId,
    record.taskId,
    record.failedDispatchId,
    record.followupDispatchId,
    record.triggerSource,
    record.disposition,
    record.createdAt
  )
}

export function listReworkEventsForRun(db: DatabaseSync, runId: string): EterReworkEventRecord[] {
  return db
    .prepare('SELECT * FROM eter_rework_events WHERE run_id = ? ORDER BY created_at ASC')
    .all(runId)
    .map((row) => mapReworkRow(row))
}

export function upsertIntegrationRecord(db: DatabaseSync, record: EterIntegrationRecord): void {
  db.prepare(
    `INSERT INTO eter_integrations (
      integration_id, run_id, target_worktree_id, integration_worktree_id, integration_branch,
      run_base_oid, pre_step_head_oid, integrated_dispatches_json, conflict_files_json,
      integration_checks_status, status, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(integration_id) DO UPDATE SET
      integration_worktree_id = excluded.integration_worktree_id,
      pre_step_head_oid = excluded.pre_step_head_oid,
      integrated_dispatches_json = excluded.integrated_dispatches_json,
      conflict_files_json = excluded.conflict_files_json,
      integration_checks_status = excluded.integration_checks_status,
      status = excluded.status,
      updated_at = excluded.updated_at`
  ).run(
    record.integrationId,
    record.runId,
    record.targetWorktreeId,
    record.integrationWorktreeId,
    record.integrationBranch,
    record.runBaseOid,
    record.preStepHeadOid,
    record.integratedDispatchesJson,
    record.conflictFilesJson,
    record.integrationChecksStatus,
    record.status,
    record.updatedAt
  )
}

export function findIntegrationByRun(
  db: DatabaseSync,
  runId: string
): EterIntegrationRecord | null {
  const row = db
    .prepare('SELECT * FROM eter_integrations WHERE run_id = ? ORDER BY updated_at DESC LIMIT 1')
    .get(runId)
  return row ? mapIntegrationRow(row) : null
}

export function queryCategoryFirstPassStats(
  db: DatabaseSync,
  category: string,
  agent: string,
  model: string | null
): CategoryFirstPassStats {
  const row = db
    .prepare(
      `SELECT
        COUNT(*) AS sample_count,
        COALESCE(SUM(CASE
          WHEN EXISTS (
            SELECT 1 FROM eter_rework_events r WHERE r.failed_dispatch_id = d.dispatch_id
          ) THEN 0
          WHEN EXISTS (
            SELECT 1 FROM eter_check_executions c WHERE c.dispatch_id = d.dispatch_id AND c.attempt_number = 1 AND c.exit_code != 0
          ) THEN 0
          ELSE 1
        END), 0) AS first_pass_count
      FROM eter_dispatch_decisions d
      WHERE d.task_category = ? AND d.selected_agent = ? AND d.selected_model IS ?`
    )
    .get(category, agent, model)
  if (!row) {
    return { sampleCount: 0, firstPassSuccessCount: 0, firstPassSuccessRate: null }
  }
  const sampleCount = readNum(row, 'sample_count')
  const firstPassSuccessCount = readNum(row, 'first_pass_count')
  return {
    sampleCount,
    firstPassSuccessCount,
    firstPassSuccessRate: sampleCount > 0 ? firstPassSuccessCount / sampleCount : null
  }
}
