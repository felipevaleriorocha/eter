import type { ObservabilityLevel } from '../db/telemetry-types'

export type RawUsage =
  | {
      provider: 'codex'
      inputTokens: number
      cachedInputTokens: number
      outputTokens: number
      reasoningOutputTokens?: number
    }
  | {
      provider: 'claude'
      inputTokens: number
      cacheReadInputTokens: number
      cacheCreationInputTokens: number
      outputTokens: number
      reportedCostUsd?: number | null
    }
  | {
      provider: 'other'
      name: string
      inputTokens?: number | null
      outputTokens?: number | null
    }

export type NormalizedUsage = {
  provider: string
  observabilityLevel: ObservabilityLevel
  uncachedInputTokens: number | null
  cachedReadTokens: number | null
  cacheWriteTokens: number | null
  outputTokens: number | null
  reportedCostUsd: number | null
}

export type NormalizedUsageTotals = {
  uncachedTokens: number
  cachedReadTokens: number
  reportedCostUsd: number
}

function sanitizeNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0
}

function sanitizeOptionalNonNegative(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : sanitizeNonNegative(value)
}

export function normalizeUsage(raw: RawUsage): NormalizedUsage {
  if (raw.provider === 'codex') {
    // Codex input_tokens already includes cached_input_tokens; output_tokens includes reasoning.
    const input = sanitizeNonNegative(raw.inputTokens)
    const cached = sanitizeNonNegative(raw.cachedInputTokens)
    const output = sanitizeNonNegative(raw.outputTokens)
    return {
      provider: 'codex',
      observabilityLevel: 'observed',
      uncachedInputTokens: Math.max(0, input - cached),
      cachedReadTokens: cached,
      cacheWriteTokens: 0,
      outputTokens: output,
      reportedCostUsd: null
    }
  }

  if (raw.provider === 'claude') {
    // Claude input_tokens excludes cache_read and cache_creation tokens.
    return {
      provider: 'claude',
      observabilityLevel: 'observed',
      uncachedInputTokens: sanitizeNonNegative(raw.inputTokens),
      cachedReadTokens: sanitizeNonNegative(raw.cacheReadInputTokens),
      cacheWriteTokens: sanitizeNonNegative(raw.cacheCreationInputTokens),
      outputTokens: sanitizeNonNegative(raw.outputTokens),
      reportedCostUsd: sanitizeOptionalNonNegative(raw.reportedCostUsd)
    }
  }

  const inputTokens = raw.inputTokens
  const outputTokens = raw.outputTokens
  if (
    typeof inputTokens === 'number' &&
    Number.isFinite(inputTokens) &&
    typeof outputTokens === 'number' &&
    Number.isFinite(outputTokens)
  ) {
    return {
      provider: raw.name,
      observabilityLevel: 'table_estimated',
      uncachedInputTokens: sanitizeNonNegative(inputTokens),
      cachedReadTokens: null,
      cacheWriteTokens: null,
      outputTokens: sanitizeNonNegative(outputTokens),
      reportedCostUsd: null
    }
  }

  return {
    provider: raw.name,
    observabilityLevel: 'unverifiable',
    uncachedInputTokens: null,
    cachedReadTokens: null,
    cacheWriteTokens: null,
    outputTokens: null,
    reportedCostUsd: null
  }
}

export function uncachedTokenTotal(usage: NormalizedUsage): number {
  return (
    sanitizeNonNegative(usage.uncachedInputTokens ?? 0) +
    sanitizeNonNegative(usage.cacheWriteTokens ?? 0) +
    sanitizeNonNegative(usage.outputTokens ?? 0)
  )
}

export function sumNormalizedUsage(items: readonly NormalizedUsage[]): NormalizedUsageTotals {
  let uncachedTokens = 0
  let cachedReadTokens = 0
  let reportedCostUsd = 0

  for (const item of items) {
    uncachedTokens += uncachedTokenTotal(item)
    cachedReadTokens += sanitizeNonNegative(item.cachedReadTokens ?? 0)
    reportedCostUsd += sanitizeNonNegative(item.reportedCostUsd ?? 0)
  }

  return { uncachedTokens, cachedReadTokens, reportedCostUsd }
}
