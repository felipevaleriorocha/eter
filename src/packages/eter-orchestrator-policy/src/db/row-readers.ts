import type { SQLOutputValue } from 'node:sqlite'
import type {
  ApprovalMode,
  BillingMode,
  IntegrationStatus,
  ObservabilityLevel,
  PolicyProfile,
  ReviewVerdict,
  ReworkDisposition,
  ReworkTriggerSource,
  RoutingStepMatched,
  TriageRegime,
  WorkerRole
} from './telemetry-types'

export type SqlRow = Record<string, SQLOutputValue>

export function readStr(row: SqlRow, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') {
    throw new Error(`Expected string column "${key}", got ${typeof value}`)
  }
  return value
}

export function readNullStr(row: SqlRow, key: string): string | null {
  const value = row[key]
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value !== 'string') {
    throw new Error(`Expected nullable string column "${key}", got ${typeof value}`)
  }
  return value
}

export function readNum(row: SqlRow, key: string): number {
  const value = row[key]
  if (typeof value !== 'number') {
    throw new Error(`Expected number column "${key}", got ${typeof value}`)
  }
  return value
}

export function readNullNum(row: SqlRow, key: string): number | null {
  const value = row[key]
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value !== 'number') {
    throw new Error(`Expected nullable number column "${key}", got ${typeof value}`)
  }
  return value
}

export function readBool(row: SqlRow, key: string): boolean {
  return readNum(row, key) === 1
}

export function readNullBool(row: SqlRow, key: string): boolean | null {
  const value = readNullNum(row, key)
  if (value === null) {
    return null
  }
  return value === 1
}

export function readEnum<T extends string>(row: SqlRow, key: string, allowed: readonly T[]): T {
  const value = readStr(row, key)
  const matched = allowed.find((item) => item === value)
  if (!matched) {
    throw new Error(`Unexpected value "${value}" in column "${key}"`)
  }
  return matched
}

export function readNullEnum<T extends string>(
  row: SqlRow,
  key: string,
  allowed: readonly T[]
): T | null {
  const value = readNullStr(row, key)
  if (value === null) {
    return null
  }
  const matched = allowed.find((item) => item === value)
  if (!matched) {
    throw new Error(`Unexpected value "${value}" in column "${key}"`)
  }
  return matched
}

export const TRIAGE_REGIMES: readonly TriageRegime[] = ['solo', 'scouts', 'dag']
export const APPROVAL_MODES: readonly ApprovalMode[] = ['plan_review', 'auto']
export const POLICY_PROFILES: readonly PolicyProfile[] = ['savings', 'balanced', 'max_quality']
export const WORKER_ROLES: readonly WorkerRole[] = ['implementer', 'scout', 'reviewer']
export const BILLING_MODES: readonly BillingMode[] = ['subscription', 'api', 'local', 'unknown']
export const ROUTING_STEPS: readonly RoutingStepMatched[] = [
  'manual_override',
  'coordinator_recommendation',
  'specialty_rule',
  'tier_profile',
  'quota_arbitrage',
  'fallback'
]
export const OBSERVABILITY_LEVELS: readonly ObservabilityLevel[] = [
  'observed',
  'table_estimated',
  'unverifiable'
]
export const REVIEW_VERDICTS: readonly ReviewVerdict[] = [
  'approved',
  'changes_requested',
  'escalated'
]
export const REWORK_SOURCES: readonly ReworkTriggerSource[] = [
  'check_failure',
  'cross_review',
  'crash_recovery',
  'read_only_violation',
  'human_feedback'
]
export const REWORK_DISPOSITIONS: readonly ReworkDisposition[] = ['used', 'partial', 'discarded']
export const INTEGRATION_STATUSES: readonly IntegrationStatus[] = [
  'pending',
  'integrating',
  'conflict',
  'checks_failed',
  'ready_to_apply',
  'applied',
  'aborted'
]
