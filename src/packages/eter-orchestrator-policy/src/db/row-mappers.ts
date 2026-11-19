import {
  APPROVAL_MODES,
  BILLING_MODES,
  OBSERVABILITY_LEVELS,
  POLICY_PROFILES,
  ROUTING_STEPS,
  TRIAGE_REGIMES,
  WORKER_ROLES,
  readBool,
  readEnum,
  readNullBool,
  readNullNum,
  readNullStr,
  readNum,
  readStr,
  type SqlRow
} from './row-readers'
import type {
  EterConsumptionLedgerRecord,
  EterDispatchDecisionRecord,
  EterPlanRecord,
  EterRunMetaRecord
} from './telemetry-types'

export function mapRunRow(row: SqlRow): EterRunMetaRecord {
  return {
    runId: readStr(row, 'run_id'),
    workspaceId: readStr(row, 'workspace_id'),
    isGitRepo: readBool(row, 'is_git_repo'),
    triageRegime: readEnum(row, 'triage_regime', TRIAGE_REGIMES),
    triageReasonJson: readNullStr(row, 'triage_reason_json'),
    approvalMode: readEnum(row, 'approval_mode', APPROVAL_MODES),
    profile: readEnum(row, 'profile', POLICY_PROFILES),
    budgetPolicyJson: readStr(row, 'budget_policy_json'),
    startedAt: readStr(row, 'started_at'),
    finishedAt: readNullStr(row, 'finished_at'),
    finalStatus: readNullStr(row, 'final_status')
  }
}

export function mapPlanRow(row: SqlRow): EterPlanRecord {
  return {
    planId: readStr(row, 'plan_id'),
    runId: readStr(row, 'run_id'),
    revisionNumber: readNum(row, 'revision_number'),
    submittedByAgent: readStr(row, 'submitted_by_agent'),
    submittedByModel: readNullStr(row, 'submitted_by_model'),
    rawPlanJson: readStr(row, 'raw_plan_json'),
    dagValidationOk: readBool(row, 'dag_validation_ok'),
    dagErrorsJson: readNullStr(row, 'dag_errors_json'),
    userApproved: readBool(row, 'user_approved'),
    userEditsJson: readNullStr(row, 'user_edits_json'),
    createdAt: readStr(row, 'created_at')
  }
}

export function mapDispatchRow(row: SqlRow): EterDispatchDecisionRecord {
  return {
    dispatchId: readStr(row, 'dispatch_id'),
    runId: readStr(row, 'run_id'),
    taskId: readStr(row, 'task_id'),
    role: readEnum(row, 'role', WORKER_ROLES),
    wasSkillBypassed: readBool(row, 'was_skill_bypassed'),
    taskCategory: readNullStr(row, 'task_category'),
    complexity: readNullStr(row, 'complexity'),
    riskLevel: readNullStr(row, 'risk_level'),
    filesDeclaredCount: readNum(row, 'files_declared_count'),
    requestedAgent: readNullStr(row, 'requested_agent'),
    requestedModel: readNullStr(row, 'requested_model'),
    recommendedAgent: readNullStr(row, 'recommended_agent'),
    recommendedModel: readNullStr(row, 'recommended_model'),
    recommendationRationale: readNullStr(row, 'recommendation_rationale'),
    recommendationAccepted: readNullBool(row, 'recommendation_accepted'),
    recommendationOverrideReason: readNullStr(row, 'recommendation_override_reason'),
    selectedAgent: readStr(row, 'selected_agent'),
    selectedModel: readNullStr(row, 'selected_model'),
    selectedEffort: readNullStr(row, 'selected_effort'),
    billingMode: readEnum(row, 'billing_mode', BILLING_MODES),
    routingStepMatched: readEnum(row, 'routing_step_matched', ROUTING_STEPS),
    routingReasonJson: readStr(row, 'routing_reason_json'),
    liveQuotaPctAtStart: readNullNum(row, 'live_quota_pct_at_start'),
    worktreeMode: readStr(row, 'worktree_mode'),
    mcpsSuppressedJson: readNullStr(row, 'mcps_suppressed_json'),
    createdAt: readStr(row, 'created_at')
  }
}

export function mapConsumptionRow(row: SqlRow): EterConsumptionLedgerRecord {
  return {
    dispatchId: readStr(row, 'dispatch_id'),
    provider: readStr(row, 'provider'),
    model: readNullStr(row, 'model'),
    observabilityLevel: readEnum(row, 'observability_level', OBSERVABILITY_LEVELS),
    uncachedInputTokens: readNullNum(row, 'uncached_input_tokens'),
    cachedReadTokens: readNullNum(row, 'cached_read_tokens'),
    cacheWriteTokens: readNullNum(row, 'cache_write_tokens'),
    outputTokens: readNullNum(row, 'output_tokens'),
    reportedCostUsd: readNullNum(row, 'reported_cost_usd'),
    tableEstimatedCostUsd: readNullNum(row, 'table_estimated_cost_usd'),
    quotaWindowKey: readNullStr(row, 'quota_window_key'),
    quotaDeltaPct: readNullNum(row, 'quota_delta_pct'),
    coldStartMs: readNullNum(row, 'cold_start_ms'),
    wallDurationMs: readNullNum(row, 'wall_duration_ms'),
    turnsCount: readNum(row, 'turns_count'),
    updatedAt: readStr(row, 'updated_at')
  }
}
