import type { DatabaseSync } from 'node:sqlite'

export const ETER_SCHEMA_VERSION = 1

const V1_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS eter_schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS eter_runs_meta (
  run_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  is_git_repo INTEGER NOT NULL CHECK (is_git_repo IN (0, 1)),
  triage_regime TEXT NOT NULL CHECK (triage_regime IN ('solo', 'scouts', 'dag')),
  triage_reason_json TEXT,
  approval_mode TEXT NOT NULL CHECK (approval_mode IN ('plan_review', 'auto')),
  profile TEXT NOT NULL CHECK (profile IN ('savings', 'balanced', 'max_quality')),
  budget_policy_json TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  final_status TEXT
);

CREATE TABLE IF NOT EXISTS eter_plans (
  plan_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES eter_runs_meta(run_id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL,
  submitted_by_agent TEXT NOT NULL,
  submitted_by_model TEXT,
  raw_plan_json TEXT NOT NULL,
  dag_validation_ok INTEGER NOT NULL CHECK (dag_validation_ok IN (0, 1)),
  dag_errors_json TEXT,
  user_approved INTEGER NOT NULL CHECK (user_approved IN (0, 1)),
  user_edits_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS eter_dispatch_decisions (
  dispatch_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES eter_runs_meta(run_id) ON DELETE CASCADE,
  task_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('implementer', 'scout', 'reviewer')),
  was_skill_bypassed INTEGER NOT NULL CHECK (was_skill_bypassed IN (0, 1)),
  task_category TEXT,
  complexity TEXT,
  risk_level TEXT,
  files_declared_count INTEGER NOT NULL DEFAULT 0,
  requested_agent TEXT,
  requested_model TEXT,
  recommended_agent TEXT,
  recommended_model TEXT,
  recommendation_rationale TEXT,
  recommendation_accepted INTEGER CHECK (recommendation_accepted IN (0, 1)),
  recommendation_override_reason TEXT,
  selected_agent TEXT NOT NULL,
  selected_model TEXT,
  selected_effort TEXT,
  billing_mode TEXT NOT NULL CHECK (billing_mode IN ('subscription', 'api', 'local', 'unknown')),
  routing_step_matched TEXT NOT NULL CHECK (
    routing_step_matched IN (
      'manual_override',
      'coordinator_recommendation',
      'specialty_rule',
      'tier_profile',
      'quota_arbitrage',
      'fallback'
    )
  ),
  routing_reason_json TEXT NOT NULL,
  live_quota_pct_at_start REAL,
  worktree_mode TEXT NOT NULL,
  mcps_suppressed_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS eter_consumption_ledger (
  dispatch_id TEXT PRIMARY KEY REFERENCES eter_dispatch_decisions(dispatch_id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model TEXT,
  observability_level TEXT NOT NULL CHECK (observability_level IN ('observed', 'table_estimated', 'unverifiable')),
  uncached_input_tokens INTEGER,
  cached_read_tokens INTEGER,
  cache_write_tokens INTEGER,
  output_tokens INTEGER,
  reported_cost_usd REAL,
  table_estimated_cost_usd REAL,
  quota_window_key TEXT,
  quota_delta_pct REAL,
  cold_start_ms INTEGER,
  wall_duration_ms INTEGER,
  turns_count INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS eter_check_executions (
  check_id TEXT PRIMARY KEY,
  dispatch_id TEXT NOT NULL REFERENCES eter_dispatch_decisions(dispatch_id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL,
  commands_json TEXT NOT NULL,
  exit_code INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  failure_sha256 TEXT,
  aborted_by_anti_loop INTEGER NOT NULL CHECK (aborted_by_anti_loop IN (0, 1)),
  redacted_output_tail TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS eter_review_verdicts (
  review_id TEXT PRIMARY KEY,
  target_dispatch_id TEXT NOT NULL REFERENCES eter_dispatch_decisions(dispatch_id) ON DELETE CASCADE,
  reviewer_dispatch_id TEXT,
  reviewer_agent TEXT NOT NULL,
  reviewer_model TEXT,
  verdict TEXT NOT NULL CHECK (verdict IN ('approved', 'changes_requested', 'escalated')),
  valid_findings_count INTEGER NOT NULL DEFAULT 0,
  discarded_hallucinated_findings_count INTEGER NOT NULL DEFAULT 0,
  read_only_hash_verified INTEGER NOT NULL CHECK (read_only_hash_verified IN (0, 1)),
  findings_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS eter_rework_events (
  rework_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES eter_runs_meta(run_id) ON DELETE CASCADE,
  task_id TEXT NOT NULL,
  failed_dispatch_id TEXT NOT NULL REFERENCES eter_dispatch_decisions(dispatch_id) ON DELETE CASCADE,
  followup_dispatch_id TEXT,
  trigger_source TEXT NOT NULL CHECK (
    trigger_source IN ('check_failure', 'cross_review', 'crash_recovery', 'read_only_violation', 'human_feedback')
  ),
  disposition TEXT CHECK (disposition IN ('used', 'partial', 'discarded')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS eter_integrations (
  integration_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES eter_runs_meta(run_id) ON DELETE CASCADE,
  target_worktree_id TEXT NOT NULL,
  integration_worktree_id TEXT,
  integration_branch TEXT NOT NULL,
  run_base_oid TEXT NOT NULL,
  pre_step_head_oid TEXT,
  integrated_dispatches_json TEXT NOT NULL,
  conflict_files_json TEXT,
  integration_checks_status TEXT,
  status TEXT NOT NULL CHECK (
    status IN ('pending', 'integrating', 'conflict', 'checks_failed', 'ready_to_apply', 'applied', 'aborted')
  ),
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_eter_plans_run ON eter_plans(run_id, revision_number);
CREATE INDEX IF NOT EXISTS idx_eter_dispatch_run ON eter_dispatch_decisions(run_id, task_id);
CREATE INDEX IF NOT EXISTS idx_eter_dispatch_category ON eter_dispatch_decisions(task_category, selected_agent, selected_model);
CREATE INDEX IF NOT EXISTS idx_eter_checks_dispatch ON eter_check_executions(dispatch_id, attempt_number);
CREATE INDEX IF NOT EXISTS idx_eter_reviews_target ON eter_review_verdicts(target_dispatch_id);
CREATE INDEX IF NOT EXISTS idx_eter_rework_run ON eter_rework_events(run_id, task_id);
CREATE INDEX IF NOT EXISTS idx_eter_integrations_run ON eter_integrations(run_id);
`

/** Applies v1 telemetry schema idempotently inside an explicit transaction. */
export function applyV1InitialTelemetryMigration(db: DatabaseSync): void {
  const existing = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'eter_schema_migrations'"
    )
    .get()
  if (existing) {
    const applied = db
      .prepare('SELECT version FROM eter_schema_migrations WHERE version = ?')
      .get(ETER_SCHEMA_VERSION)
    if (applied) {
      return
    }
  }

  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(V1_SCHEMA_SQL)
    db.prepare(
      'INSERT OR IGNORE INTO eter_schema_migrations (version, applied_at) VALUES (?, ?)'
    ).run(ETER_SCHEMA_VERSION, new Date().toISOString())
    db.exec('COMMIT')
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // Preserve original migration failure.
    }
    throw error
  }
}
