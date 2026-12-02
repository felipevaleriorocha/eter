import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import {
  AGENT_TIERS,
  DEFAULT_AGENT_TIER_PRESETS,
  normalizeAgentTierPresets
} from '../../../../shared/settings/agent-tier-presets'
import { agentPickerCatalogAuthoritative } from '../../../../shared/agent-launch/picker/agent-launch-picker-authority'
import { agentPickerEntryOptions } from '../../../../shared/agent-launch/picker/agent-launch-picker-catalog'
import { agentLaunchSetupState } from './agent-launch-setup-state'
import { applyAgentPickerEdit } from '../../../../shared/agent-launch/picker/agent-launch-picker-edits'
import type { NewTabAgentMenuModel } from './launch-menu/new-tab-agent-menu-model'
import type { AgentChoicePatch } from '../../../../shared/agent-launch/choices/agent-launch-choices'
import type {
  AgentPickerDraft,
  AgentPickerEntry
} from '../../../../shared/agent-launch/picker/agent-launch-picker'

export function AgentTierPresetControls({
  entry,
  draft,
  surface,
  setupDisabled,
  disabled,
  model,
  pick
}: {
  entry?: AgentPickerEntry
  draft?: AgentPickerDraft
  surface?: AgentPickerDraft['surface']
  setupDisabled?: boolean
  disabled?: boolean
  model: NewTabAgentMenuModel
  pick: (agent: AgentPickerEntry['agent'], draft: AgentPickerDraft, entry: AgentPickerEntry) => void
}) {
  if (!entry || !draft || setupDisabled || entry.textGeneration) {
    return null
  }
  const presetDraft = surface ? { ...draft, surface } : draft
  return (
    <TierPresetButtons
      entry={entry}
      draft={presetDraft}
      disabled={disabled || model.state !== 'settled'}
      onPick={(patch) =>
        pick(
          entry.agent,
          applyAgentPickerEdit(entry, presetDraft, { kind: 'choice', patch }),
          entry
        )
      }
    />
  )
}

function TierPresetButtons({
  entry,
  draft,
  disabled,
  onPick
}: {
  entry: AgentPickerEntry
  draft: AgentPickerDraft
  disabled?: boolean
  onPick: (patch: AgentChoicePatch) => void
}) {
  const t = useTranslate()
  const configured = useAppStore((state) => state.settings?.agentTierPresets)
  const presets = normalizeAgentTierPresets(configured) ?? DEFAULT_AGENT_TIER_PRESETS
  const labels = {
    cheap: t('agentPicker.tier.cheap', 'Cheap'),
    standard: t('agentPicker.tier.standard', 'Standard'),
    strong: t('agentPicker.tier.strong', 'Strong')
  }
  if (!AGENT_TIERS.some((tier) => presets[tier]?.[entry.agent])) {
    return null
  }
  const { models, currentModel, modelDisabled } = agentLaunchSetupState(entry, draft, disabled)
  return (
    <div className="flex flex-wrap items-center gap-1 border-t border-border px-2.5 py-1.5">
      {AGENT_TIERS.map((tier) => {
        const preset = presets[tier]?.[entry.agent]
        const model = preset?.model ?? currentModel
        const available =
          preset !== undefined &&
          agentPickerCatalogAuthoritative(entry) &&
          model !== undefined &&
          entry.catalog.models.some((candidate) => candidate.id === model) &&
          models.some((candidate) => candidate.id === model)
        const effort = agentPickerEntryOptions(entry, model, draft.surface).find(
          (option) => option.id === 'effort'
        )
        const effortAvailable =
          !preset?.effort ||
          (effort?.kind.type === 'select' &&
            effort.kind.choices.some((choice) => choice.value === preset.effort))
        return (
          <Button
            key={tier}
            type="button"
            variant="outline"
            size="xs"
            disabled={
              modelDisabled ||
              !entry.surfaces.includes(draft.surface) ||
              !available ||
              !effortAvailable
            }
            onClick={() => {
              if (preset && available && effortAvailable) {
                onPick({
                  ...(preset.model ? { model: preset.model } : {}),
                  ...(preset.effort ? { options: { effort: preset.effort } } : {})
                })
              }
            }}
          >
            {labels[tier]}
          </Button>
        )
      })}
    </div>
  )
}
