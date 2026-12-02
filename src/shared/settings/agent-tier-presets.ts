import type { TuiAgent } from '../agent-launch/catalog/tui-agent'
import { isTuiAgent } from '../agent-launch/catalog/tui-agent-config'
import { normalizeAgentModelOptionChoices } from '../agent-launch/choices/agent-launch-choices'

export const AGENT_TIERS = ['cheap', 'standard', 'strong'] as const
export type AgentTier = (typeof AGENT_TIERS)[number]
export type AgentTierPreset = { model?: string; effort?: string }
export type AgentTierPresets = Partial<
  Record<AgentTier, Partial<Record<TuiAgent, AgentTierPreset>>>
>

export const DEFAULT_AGENT_TIER_PRESETS: AgentTierPresets = {
  cheap: {
    claude: { model: 'haiku', effort: 'low' },
    codex: { model: 'gpt-6-luna', effort: 'low' },
    antigravity: { model: 'gemini-4-hydrogen-high' }
  },
  standard: {
    claude: { model: 'sonnet', effort: 'medium' },
    codex: { model: 'gpt-6.1-sol', effort: 'medium' },
    antigravity: { model: 'gemini-4-argon-medium' }
  },
  strong: {
    claude: { model: 'opus', effort: 'high' },
    codex: { model: 'gpt-6-astra', effort: 'high' },
    antigravity: { model: 'gemini-4-carbon-high' }
  }
}

export function normalizeAgentTierPresets(value: unknown): AgentTierPresets | undefined {
  if (value === undefined) {
    return undefined
  }
  const presets: AgentTierPresets = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return presets
  }
  const tiers = new Map<string, unknown>(Object.entries(value))
  for (const tier of AGENT_TIERS) {
    const agents = tiers.get(tier)
    if (!agents || typeof agents !== 'object' || Array.isArray(agents)) {
      continue
    }
    for (const [agent, preset] of Object.entries(agents)) {
      if (!isTuiAgent(agent) || !preset || typeof preset !== 'object' || Array.isArray(preset)) {
        continue
      }
      const fields = new Map<string, unknown>(Object.entries(preset))
      const rawEffort = fields.get('effort')
      const effort = typeof rawEffort === 'string' ? rawEffort.trim() : ''
      const normalized = normalizeAgentModelOptionChoices({
        model: fields.get('model'),
        options: effort ? { effort } : {}
      })
      if (normalized) {
        const entries = (presets[tier] ??= {})
        entries[agent] = {
          ...(normalized.model ? { model: normalized.model } : {}),
          ...(normalized.options?.effort ? { effort: normalized.options.effort } : {})
        }
      }
    }
  }
  return presets
}

export function sanitizeAgentTierPresetUpdate(
  sanitized: { agentTierPresets?: AgentTierPresets },
  updates: { agentTierPresets?: unknown }
): void {
  if ('agentTierPresets' in updates) {
    sanitized.agentTierPresets = normalizeAgentTierPresets(updates.agentTierPresets)
  }
}
