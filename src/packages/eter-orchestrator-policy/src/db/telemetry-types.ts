export type TriageRegime = 'solo' | 'scouts' | 'dag'
export type ApprovalMode = 'plan_review' | 'auto'
export type PolicyProfile = 'savings' | 'balanced' | 'max_quality'
export type WorkerRole = 'implementer' | 'scout' | 'reviewer'
export type BillingMode = 'subscription' | 'api' | 'local' | 'unknown'
export type RoutingStepMatched =
  | 'manual_override'
  | 'coordinator_recommendation'
  | 'specialty_rule'
  | 'tier_profile'
  | 'quota_arbitrage'
  | 'fallback'
export type ObservabilityLevel = 'observed' | 'table_estimated' | 'unverifiable'
export type ReviewVerdict = 'approved' | 'changes_requested' | 'escalated'
export type ReworkTriggerSource =
  | 'check_failure'
  | 'cross_review'
  | 'crash_recovery'
  | 'read_only_violation'
  | 'human_feedback'
export type ReworkDisposition = 'used' | 'partial' | 'discarded'
export type IntegrationStatus =
  | 'pending'
  | 'integrating'
  | 'conflict'
  | 'checks_failed'
  | 'ready_to_apply'
  | 'applied'
  | 'aborted'

export type EterRunMetaRecord = {
  runId: string
  workspaceId: string
  isGitRepo: boolean
  triageRegime: TriageRegime
  triageReasonJson: string | null
  approvalMode: ApprovalMode
  profile: PolicyProfile
  budgetPolicyJson: string
  startedAt: string
  finishedAt: string | null
  finalStatus: string | null
}

export type EterPlanRecord = {
  planId: string
  runId: string
  revisionNumber: number
  submittedByAgent: string
  submittedByModel: string | null
  rawPlanJson: string
  dagValidationOk: boolean
  dagErrorsJson: string | null
  userApproved: boolean
  userEditsJson: string | null
  createdAt: string
}

export type EterDispatchDecisionRecord = {
  dispatchId: string
  runId: string
  taskId: string
  role: WorkerRole
  wasSkillBypassed: boolean
  taskCategory: string | null
  complexity: string | null
  riskLevel: string | null
  filesDeclaredCount: number
  requestedAgent: string | null
  requestedModel: string | null
  recommendedAgent: string | null
  recommendedModel: string | null
  recommendationRationale: string | null
  recommendationAccepted: boolean | null
  recommendationOverrideReason: string | null
  selectedAgent: string
  selectedModel: string | null
  selectedEffort: string | null
  billingMode: BillingMode
  routingStepMatched: RoutingStepMatched
  routingReasonJson: string
  liveQuotaPctAtStart: number | null
  worktreeMode: string
  mcpsSuppressedJson: string | null
  createdAt: string
}

export type EterConsumptionLedgerRecord = {
  dispatchId: string
  provider: string
  model: string | null
  observabilityLevel: ObservabilityLevel
  uncachedInputTokens: number | null
  cachedReadTokens: number | null
  cacheWriteTokens: number | null
  outputTokens: number | null
  reportedCostUsd: number | null
  tableEstimatedCostUsd: number | null
  quotaWindowKey: string | null
  quotaDeltaPct: number | null
  coldStartMs: number | null
  wallDurationMs: number | null
  turnsCount: number
  updatedAt: string
}

export type EterCheckExecutionRecord = {
  checkId: string
  dispatchId: string
  attemptNumber: number
  commandsJson: string
  exitCode: number
  durationMs: number
  failureSha256: string | null
  abortedByAntiLoop: boolean
  redactedOutputTail: string | null
  createdAt: string
}

export type EterReviewVerdictRecord = {
  reviewId: string
  targetDispatchId: string
  reviewerDispatchId: string | null
  reviewerAgent: string
  reviewerModel: string | null
  verdict: ReviewVerdict
  validFindingsCount: number
  discardedHallucinatedFindingsCount: number
  readOnlyHashVerified: boolean
  findingsJson: string
  createdAt: string
}

export type EterReworkEventRecord = {
  reworkId: string
  runId: string
  taskId: string
  failedDispatchId: string
  followupDispatchId: string | null
  triggerSource: ReworkTriggerSource
  disposition: ReworkDisposition | null
  createdAt: string
}

export type EterIntegrationRecord = {
  integrationId: string
  runId: string
  targetWorktreeId: string
  integrationWorktreeId: string | null
  integrationBranch: string
  runBaseOid: string
  preStepHeadOid: string | null
  integratedDispatchesJson: string
  conflictFilesJson: string | null
  integrationChecksStatus: string | null
  status: IntegrationStatus
  updatedAt: string
}

export type CategoryFirstPassStats = {
  sampleCount: number
  firstPassSuccessCount: number
  firstPassSuccessRate: number | null
}
