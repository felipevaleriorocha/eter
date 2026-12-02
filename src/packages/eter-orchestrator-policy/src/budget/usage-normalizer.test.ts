import { describe, expect, it } from 'vitest'
import { normalizeUsage, sumNormalizedUsage, uncachedTokenTotal } from './usage-normalizer'

describe('normalizeUsage', () => {
  it('subtracts Codex cached input without double counting cache or reasoning', () => {
    const normalized = normalizeUsage({
      provider: 'codex',
      inputTokens: 1000,
      cachedInputTokens: 800,
      outputTokens: 250,
      reasoningOutputTokens: 120
    })

    expect(normalized).toEqual({
      provider: 'codex',
      observabilityLevel: 'observed',
      uncachedInputTokens: 200,
      cachedReadTokens: 800,
      cacheWriteTokens: 0,
      outputTokens: 250,
      reportedCostUsd: null
    })
    expect(uncachedTokenTotal(normalized)).toBe(450)
  })

  it('clamps Codex uncached input to zero and sanitizes negative or non-finite values', () => {
    const overCached = normalizeUsage({
      provider: 'codex',
      inputTokens: 400,
      cachedInputTokens: 900,
      outputTokens: 100
    })
    expect(overCached.uncachedInputTokens).toBe(0)
    expect(overCached.cachedReadTokens).toBe(900)
    expect(uncachedTokenTotal(overCached)).toBe(100)

    const invalid = normalizeUsage({
      provider: 'codex',
      inputTokens: Number.NaN,
      cachedInputTokens: -50,
      outputTokens: Number.POSITIVE_INFINITY
    })
    expect(invalid).toEqual({
      provider: 'codex',
      observabilityLevel: 'observed',
      uncachedInputTokens: 0,
      cachedReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      reportedCostUsd: null
    })
  })

  it('keeps Claude cache read out of uncached totals and preserves cache write', () => {
    const normalized = normalizeUsage({
      provider: 'claude',
      inputTokens: 400,
      cacheReadInputTokens: 3000,
      cacheCreationInputTokens: 600,
      outputTokens: 200,
      reportedCostUsd: 0.125
    })

    expect(normalized).toEqual({
      provider: 'claude',
      observabilityLevel: 'observed',
      uncachedInputTokens: 400,
      cachedReadTokens: 3000,
      cacheWriteTokens: 600,
      outputTokens: 200,
      reportedCostUsd: 0.125
    })
    expect(uncachedTokenTotal(normalized)).toBe(1200)
  })

  it('sanitizes invalid Claude numbers while keeping omitted or null cost as null', () => {
    const omittedCost = normalizeUsage({
      provider: 'claude',
      inputTokens: -10,
      cacheReadInputTokens: Number.NaN,
      cacheCreationInputTokens: Number.NEGATIVE_INFINITY,
      outputTokens: 50
    })
    expect(omittedCost).toEqual({
      provider: 'claude',
      observabilityLevel: 'observed',
      uncachedInputTokens: 0,
      cachedReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 50,
      reportedCostUsd: null
    })

    const badCost = normalizeUsage({
      provider: 'claude',
      inputTokens: 10,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      outputTokens: 20,
      reportedCostUsd: -0.5
    })
    expect(badCost.reportedCostUsd).toBe(0)
  })

  it('marks other providers as table_estimated when both token counts are finite', () => {
    const normalized = normalizeUsage({
      provider: 'other',
      name: 'gemini',
      inputTokens: 500,
      outputTokens: 150
    })

    expect(normalized).toEqual({
      provider: 'gemini',
      observabilityLevel: 'table_estimated',
      uncachedInputTokens: 500,
      cachedReadTokens: null,
      cacheWriteTokens: null,
      outputTokens: 150,
      reportedCostUsd: null
    })
    expect(uncachedTokenTotal(normalized)).toBe(650)
  })

  it('marks other providers as unverifiable when tokens are missing or non-finite', () => {
    const missingOutput = normalizeUsage({
      provider: 'other',
      name: 'opencode',
      inputTokens: 500,
      outputTokens: null
    })
    const nonFiniteInput = normalizeUsage({
      provider: 'other',
      name: 'opencode',
      inputTokens: Number.NaN,
      outputTokens: 100
    })

    const expected = {
      provider: 'opencode',
      observabilityLevel: 'unverifiable',
      uncachedInputTokens: null,
      cachedReadTokens: null,
      cacheWriteTokens: null,
      outputTokens: null,
      reportedCostUsd: null
    }
    expect(missingOutput).toEqual(expected)
    expect(nonFiniteInput).toEqual(expected)
    expect(uncachedTokenTotal(missingOutput)).toBe(0)
  })
})

describe('sumNormalizedUsage', () => {
  it('sums uncached tokens, cached reads and reported cost across providers', () => {
    const codex = normalizeUsage({
      provider: 'codex',
      inputTokens: 1000,
      cachedInputTokens: 800,
      outputTokens: 200
    })
    const claude = normalizeUsage({
      provider: 'claude',
      inputTokens: 300,
      cacheReadInputTokens: 1500,
      cacheCreationInputTokens: 400,
      outputTokens: 100,
      reportedCostUsd: 0.25
    })
    const unverifiable = normalizeUsage({
      provider: 'other',
      name: 'local-cli'
    })

    expect(sumNormalizedUsage([codex, claude, unverifiable])).toEqual({
      uncachedTokens: 1200,
      cachedReadTokens: 2300,
      reportedCostUsd: 0.25
    })
    expect(sumNormalizedUsage([])).toEqual({
      uncachedTokens: 0,
      cachedReadTokens: 0,
      reportedCostUsd: 0
    })
  })
})
