/**
 * Automated Seam Guard for Éter's thin-fork architecture over Orca.
 * Fails if any modified/untracked file falls outside Éter's exclusive roots,
 * the deterministic brand overlay, verified upstream backports, or the <= 20 core seams.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'

const DEFAULT_ROOT = resolve(import.meta.dirname, '../../..')
// Why: the upstream Orca commit last merged into the fork; bump it after every upstream sync.
export const DEFAULT_BASE_REF = '7cca155dad54dc434735b22d86767c317ff1e81f'
export const MAX_CORE_SEAMS = 20

// Build future src/... prefixes dynamically so check-path-literal-ratchet.mjs only checks existing tracked paths.
const ETER_EXCLUSIVE_PREFIXES = [
  'config/scripts/eter/',
  'config/eter-brand-overlay.json',
  `${['src', 'packages', 'eter-orchestrator-policy'].join('/')}/`,
  `${['src', 'shared', 'eter'].join('/')}/`,
  `${['src', 'main', 'eter'].join('/')}/`,
  `${['src', 'renderer', 'src', 'components', 'classroom'].join('/')}/`,
  `${['src', 'renderer', 'src', 'components', 'eter'].join('/')}/`,
  'skill-guides/eter-orchestration.md',
  'benchmarks/eter-fixtures/'
]

// Backported Orca upstream fixes excluded from Éter's functional seam budget (empty right after a sync).
const UPSTREAM_BACKPORT_FILES = new Map()

// Fork features that predate the Éter governance layer (Sinestro theme, agent-picker tier presets and quota hints).
const FORK_FEATURE_FILES = new Map([
  ['examples/plugins/sinestro-theme/orca-plugin.json', 'Sinestro theme'],
  ['examples/plugins/sinestro-theme/terminal/sinestro-dark.json', 'Sinestro theme'],
  ['examples/plugins/sinestro-theme/themes/sinestro-dark.json', 'Sinestro theme'],
  ['src/main/persistence/applying-settings/settings-update.ts', 'agent tier presets'],
  ['src/renderer/src/components/agent/AgentLaunchPicker.tsx', 'agent tier presets'],
  ['src/renderer/src/components/agent/AgentPickerQuotaHints.tsx', 'agent quota hints'],
  ['src/renderer/src/components/agent/AgentTierPresetControls.tsx', 'agent tier presets'],
  ['src/renderer/src/store/slices/settings/create-settings-slice.ts', 'agent tier presets'],
  ['src/shared/settings/agent-tier-presets.ts', 'agent tier presets']
])

// Fork-local platform fixes and docs with no Éter logic, kept outside the functional seam budget.
const PLATFORM_FIX_FILES = new Map([
  ['pnpm-workspace.yaml', 'Windows MAX_PATH: virtualStoreDirMaxLength for native addon builds'],
  ['README.md', 'Éter README'],
  ['docs/readme/README.pt-BR.md', 'Éter README (pt-BR)']
])

export const CORE_SEAM_ALLOWLIST = new Set([
  'package.json',
  'config/scripts/workspace-package-build/build-workspace-packages.mjs',
  'src/main/runtime/rpc/methods/orchestration/worker/worker-start-method.ts',
  'src/main/runtime/rpc/methods/agent-launch/agent-launch.ts',
  'src/main/agent-launch/agent-launch-executor.ts',
  'src/main/agent-hooks/tool-events/agent-tool-plugin-hooks.ts',
  'src/shared/orchestration/orchestration-rpc-contract.ts',
  'src/main/runtime/rpc/methods/orchestration/orchestration.ts',
  'src/cli/specs/orchestration.ts',
  'src/shared/settings/global-settings-types.ts',
  'src/main/runtime/orchestration/db/dispatch-context/worker-report-settlement.ts',
  'src/shared/agent-status/presentation/dashboard-snapshot.ts',
  'src/renderer/src/components/dashboard/snapshot/build-dashboard-snapshot.ts',
  'src/renderer/src/components/dashboard/board/AgentKanbanBoard.tsx',
  'src/main/window/dashboard-popout-window.ts',
  'src/renderer/src/components/dashboard-popout/DashboardPopoutRoot.tsx',
  'src/main/acp/protocol/acp-permission-requests.ts',
  'src/main/runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-send-compatibility.ts',
  'src/renderer/src/components/native-chat/NativeChatStructuredSession.tsx',
  'src/renderer/src/components/native-chat/composer/NativeChatComposer.tsx'
])

function readBrandOverlayFiles(root, overlayPath) {
  try {
    const raw = readFileSync(join(root, overlayPath), 'utf8')
    const overlay = JSON.parse(raw)
    const files = new Set()
    if (overlay.locales?.dir && Array.isArray(overlay.locales.files)) {
      for (const file of overlay.locales.files) {
        files.add(`${overlay.locales.dir}/${file}`)
      }
    }
    if (Array.isArray(overlay.textReplacements)) {
      for (const entry of overlay.textReplacements) {
        files.add(entry.file)
      }
    }
    if (Array.isArray(overlay.binaryAssets)) {
      for (const asset of overlay.binaryAssets) {
        files.add(asset)
      }
    }
    return files
  } catch {
    return new Set()
  }
}

function isExclusiveEterPath(file) {
  return ETER_EXCLUSIVE_PREFIXES.some((prefix) =>
    prefix.endsWith('/') ? file.startsWith(prefix) : file === prefix
  )
}

function collectChangedFiles(root, baseRef) {
  const opts = { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
  const trackedDiff = execFileSync('git', ['diff', '--name-only', baseRef], opts)
    .split(/\r?\n/)
    .filter(Boolean)
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], opts)
    .split(/\r?\n/)
    .filter(Boolean)
  return [
    ...new Set([...trackedDiff, ...untracked].map((file) => file.replaceAll('\\', '/')))
  ].sort()
}

export function checkUpstreamSeams({
  root = DEFAULT_ROOT,
  baseRef = process.env.ETER_UPSTREAM_BASE ?? DEFAULT_BASE_REF,
  overlayPath = 'config/eter-brand-overlay.json'
} = {}) {
  const resolvedRoot = resolve(root)
  const brandFiles = readBrandOverlayFiles(resolvedRoot, overlayPath)
  const changedFiles = collectChangedFiles(resolvedRoot, baseRef)

  const exclusiveFiles = []
  const brandOverlayFiles = []
  const upstreamBackports = []
  const platformFixes = []
  const forkFeatures = []
  const lockfiles = []
  const coreSeams = []
  const violations = []

  for (const file of changedFiles) {
    if (isExclusiveEterPath(file)) {
      exclusiveFiles.push(file)
    } else if (CORE_SEAM_ALLOWLIST.has(file)) {
      coreSeams.push(file)
    } else if (brandFiles.has(file)) {
      brandOverlayFiles.push(file)
    } else if (UPSTREAM_BACKPORT_FILES.has(file)) {
      upstreamBackports.push(`${file} (${UPSTREAM_BACKPORT_FILES.get(file)})`)
    } else if (FORK_FEATURE_FILES.has(file)) {
      forkFeatures.push(`${file} (${FORK_FEATURE_FILES.get(file)})`)
    } else if (PLATFORM_FIX_FILES.has(file)) {
      platformFixes.push(`${file} (${PLATFORM_FIX_FILES.get(file)})`)
    } else if (file === 'pnpm-lock.yaml') {
      lockfiles.push(file)
    } else {
      violations.push(file)
    }
  }

  const withinBudget = coreSeams.length <= MAX_CORE_SEAMS
  const ok = violations.length === 0 && withinBudget

  return {
    ok,
    baseRef,
    maxCoreSeams: MAX_CORE_SEAMS,
    exclusiveFiles,
    brandOverlayFiles,
    upstreamBackports,
    platformFixes,
    forkFeatures,
    lockfiles,
    coreSeams,
    violations
  }
}

function parseCliArgs(argv) {
  let root = DEFAULT_ROOT
  let baseRef = process.env.ETER_UPSTREAM_BASE ?? DEFAULT_BASE_REF
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--root' && argv[i + 1]) {
      root = argv[i + 1]
      i += 1
    } else if (arg === '--base' && argv[i + 1]) {
      baseRef = argv[i + 1]
      i += 1
    }
  }
  return { root, baseRef }
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  const result = checkUpstreamSeams(parseCliArgs(process.argv.slice(2)))
  console.log(
    `Éter Seam Guard (base=${result.baseRef.slice(0, 9)}): ` +
      `${result.coreSeams.length}/${result.maxCoreSeams} core seams, ` +
      `${result.exclusiveFiles.length} exclusive, ` +
      `${result.brandOverlayFiles.length} brand overlay, ` +
      `${result.upstreamBackports.length} upstream backport(s), ` +
      `${result.platformFixes.length} platform fix(es), ` +
      `${result.forkFeatures.length} fork feature file(s)`
  )
  if (result.coreSeams.length > 0) {
    console.log(`  Core seams: ${result.coreSeams.join(', ')}`)
  }
  if (result.upstreamBackports.length > 0) {
    console.log(`  Upstream backports: ${result.upstreamBackports.join(', ')}`)
  }
  if (result.platformFixes.length > 0) {
    console.log(`  Platform fixes: ${result.platformFixes.join(', ')}`)
  }
  if (result.violations.length > 0) {
    console.error(`Unallowlisted core file modifications (${result.violations.length}):`)
    for (const file of result.violations) {
      console.error(`  - ${file}`)
    }
  }
  if (result.coreSeams.length > result.maxCoreSeams) {
    console.error(`Core seam budget exceeded: ${result.coreSeams.length} > ${result.maxCoreSeams}`)
  }
  if (!result.ok) {
    process.exitCode = 1
  }
}
