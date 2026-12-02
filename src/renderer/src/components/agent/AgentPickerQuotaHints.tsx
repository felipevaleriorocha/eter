import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { resolveAccountOwner } from '@/runtime/provider-accounts/ownership/wsl-host-account-owner'
import { useOwnerUsageRateLimits } from '../status-bar/usage/use-owner-usage-rate-limits'
import { useResetCountdownClock } from '../status-bar/usage/useResetCountdownClock'
import { formatUsagePercentageLabel } from '../status-bar/usage/usage-percentage-label'
import { clampUsedPercent } from '../../../../shared/agent-usage/display/usage-percentage-display'
import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { NewTabAgentMenuModel } from './launch-menu/new-tab-agent-menu-model'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'

// Match the rate-limit service's stale snapshot threshold.
const QUOTA_SNAPSHOT_MAX_AGE_MS = 30 * 60_000

function highestWindowUsage(limits: ProviderRateLimits | null | undefined, now: number) {
  if (
    !limits ||
    limits.status !== 'ok' ||
    limits.error ||
    limits.usageMetadata?.unverifiableOwner ||
    limits.usageMetadata?.ownerNotSetUp ||
    !Number.isFinite(limits.updatedAt) ||
    limits.updatedAt <= 0 ||
    limits.updatedAt > now ||
    now - limits.updatedAt >= QUOTA_SNAPSHOT_MAX_AGE_MS
  ) {
    return undefined
  }
  const windows = [limits.session, limits.weekly].flatMap((window) =>
    window &&
    Number.isFinite(window.usedPercent) &&
    (window.resetsAt === null || window.resetsAt > now)
      ? [clampUsedPercent(window.usedPercent)]
      : []
  )
  return windows.length ? Math.max(...windows) : undefined
}

export function AgentPickerQuotaHints({
  open,
  model,
  entries,
  selected
}: {
  open: boolean
  model: NewTabAgentMenuModel
  entries: readonly AgentPickerEntry[]
  selected: AgentPickerEntry['agent'] | null
}) {
  if (!open || model.state !== 'settled') {
    return null
  }
  return (
    <QuotaHintRows
      entries={entries}
      selected={selected}
      detected={model.detection.detectedIds ?? []}
    />
  )
}

function QuotaHintRows({
  entries,
  selected,
  detected
}: {
  entries: readonly AgentPickerEntry[]
  selected: AgentPickerEntry['agent'] | null
  detected: readonly AgentPickerEntry['agent'][]
}) {
  const t = useTranslate()
  const local = useAppStore((state) => state.rateLimits)
  const environments = useAppStore((state) => state.runtimeEnvironments)
  const owned = useOwnerUsageRateLimits(local)
  const readings = entries.map((entry) => {
    const target = structuredAgentSessionTargetForHost(
      entry.draftTarget?.executionHostId ?? entry.rows[0]?.executionHostId
    )
    if (!target) {
      return { entry }
    }
    const owner = resolveAccountOwner(target, environments)
    const limits =
      owner.target.kind === 'local'
        ? local
        : owner.target.environmentId === owned.remoteOwner?.environmentId
          ? owned.rateLimits
          : undefined
    const provider = entry.agent === 'claude-agent-teams' ? 'claude' : entry.agent
    if (
      !limits ||
      (provider !== 'claude' &&
        provider !== 'codex' &&
        provider !== 'antigravity' &&
        provider !== 'gemini')
    ) {
      return { entry }
    }
    if (provider === 'claude' || provider === 'codex') {
      const runtime = provider === 'claude' ? limits.claudeTarget : limits.codexTarget
      if (
        owner.wslHostDistro
          ? runtime.runtime !== 'wsl' || runtime.wslDistro !== owner.wslHostDistro
          : runtime.runtime !== 'host'
      ) {
        return { entry }
      }
    } else if (owner.wslHostDistro) {
      return { entry }
    }
    return { entry, limits: limits[provider] }
  })
  const now = useResetCountdownClock(
    readings.flatMap(({ limits }) => [
      limits ? limits.updatedAt + QUOTA_SNAPSHOT_MAX_AGE_MS : null,
      limits?.session?.resetsAt,
      limits?.weekly?.resetsAt
    ])
  )
  const hints = readings.flatMap(({ entry, limits }) => {
    const used = highestWindowUsage(limits, now)
    return used === undefined ? [] : [{ entry, used }]
  })
  const selectedHint = hints.find(({ entry }) => entry.agent === selected)
  const suggested =
    selectedHint && selectedHint.used >= 80
      ? hints.reduce<(typeof hints)[number] | undefined>((best, hint) => {
          const sameOwner =
            (hint.entry.draftTarget?.executionHostId ?? hint.entry.rows[0]?.executionHostId) ===
            (selectedHint.entry.draftTarget?.executionHostId ??
              selectedHint.entry.rows[0]?.executionHostId)
          return sameOwner &&
            hint.entry.agent !== selected &&
            detected.includes(hint.entry.agent) &&
            hint.used < 80 &&
            (!best || hint.used < best.used)
            ? hint
            : best
        }, undefined)
      : undefined
  if (!hints.length) {
    return null
  }
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 border-b border-border px-2.5 py-1.5">
      {hints.map(({ entry, used }) => (
        <span key={entry.agent} className="inline-flex items-center gap-1 text-2xs">
          <span className="text-muted-foreground">{entry.label}</span>
          <span className={used >= 80 ? 'text-status-warning-text' : 'text-muted-foreground'}>
            {formatUsagePercentageLabel(used, 'used', t)}
          </span>
          {entry.agent === suggested?.entry.agent ? (
            <Badge variant="secondary" className="px-1 py-0 text-2xs">
              {t('agentPicker.suggested', 'Suggested')}
            </Badge>
          ) : null}
        </span>
      ))}
    </div>
  )
}
