import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'

export type GitCommandRunner = (args: readonly string[], cwd: string) => string

export type ReadOnlyGuardFs = {
  statSync: (filePath: string) => { isFile: () => boolean; mtimeMs: number; size: number }
  readFileSync: (filePath: string) => Buffer
}

export type CaptureReadOnlyBaselineOptions = {
  gitRunner?: GitCommandRunner
  fs?: ReadOnlyGuardFs
  gitBinary?: string
}

export type FileFingerprint = { mtimeMs: number; size: number; sha256: string }

export type GitStatusEntry = {
  path: string
  origPath: string | null
  indexStatus: string
  workTreeStatus: string
  rawStatus: string
}

export type ReadOnlyBaseline = {
  root: string
  headOid: string | null
  statusEntries: readonly GitStatusEntry[]
  files: Readonly<Record<string, FileFingerprint>>
}

export type WorkerPlacement = 'ephemeral-worktree' | 'shared-workspace'

export type SharedWorkspaceEvidence = {
  matchesPreTurnBaseline: boolean
  recordedWorkerWritePaths: readonly string[]
  hasConcurrentHumanEdit: boolean
}

export type ReadOnlyTurnContext =
  | { placement: 'ephemeral-worktree'; platform?: NodeJS.Platform }
  | {
      placement: 'shared-workspace'
      evidence?: SharedWorkspaceEvidence
      platform?: NodeJS.Platform
    }

export type ReadOnlyDisposition =
  | { action: 'none' }
  | { action: 'discard_worktree'; status: 'failed'; reason: 'read_only_violation' }
  | {
      action: 'surgical_restore_file'
      status: 'failed'
      reason: 'read_only_violation'
      file: string
    }
  | {
      action: 'require_human_approval'
      status: 'failed'
      reason: 'read_only_violation_unreverted'
      files: string[]
    }

export type ReadOnlyTurnEvaluation = {
  verdict: 'clean' | 'violation'
  headChanged: boolean
  changedPaths: string[]
  disposition: ReadOnlyDisposition
}

const ALLOWED_READ_ONLY_GIT_COMMANDS = new Set(['rev-parse', 'status'])
const MAX_GIT_OUTPUT_BYTES = 16 * 1024 * 1024
const DEFAULT_FS: ReadOnlyGuardFs = {
  statSync: (filePath) => statSync(filePath),
  readFileSync: (filePath) => readFileSync(filePath)
}

function createDefaultGitRunner(gitBinary: string): GitCommandRunner {
  return (args, cwd) =>
    execFileSync(gitBinary, [...args], {
      cwd,
      encoding: 'utf8',
      shell: false,
      // Why: an unborn HEAD makes rev-parse print "fatal" to stderr; callers handle the failure.
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      maxBuffer: MAX_GIT_OUTPUT_BYTES
    })
}

function runReadOnlyGit(runner: GitCommandRunner, args: readonly string[], cwd: string): string {
  const subcommand = args[0]
  if (subcommand === undefined || !ALLOWED_READ_ONLY_GIT_COMMANDS.has(subcommand)) {
    throw new Error(`Refused non-read-only git subcommand: ${subcommand ?? '<empty>'}`)
  }
  return runner(args, cwd)
}

/** Parses raw NUL-delimited `git status --porcelain -z` output without trimming leading spaces. */
export function parseGitStatusPorcelainZ(output: string): GitStatusEntry[] {
  const tokens = output.split('\0')
  const entries: GitStatusEntry[] = []

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token.length < 4 || token[2] !== ' ') {
      continue
    }
    const indexStatus = token[0]
    const workTreeStatus = token[1]
    const rawStatus = token.slice(0, 2)
    const entryPath = token.slice(3).replaceAll('\\', '/')
    let origPath: string | null = null

    if ('RC'.includes(indexStatus) || 'RC'.includes(workTreeStatus)) {
      const nextToken = tokens[i + 1]
      if (nextToken !== undefined && nextToken.length > 0) {
        origPath = nextToken.replaceAll('\\', '/')
        i += 1
      }
    }
    entries.push({ path: entryPath, origPath, indexStatus, workTreeStatus, rawStatus })
  }

  return entries.sort(
    (a, b) => a.path.localeCompare(b.path) || (a.origPath ?? '').localeCompare(b.origPath ?? '')
  )
}

function captureFileFingerprint(filePath: string, fsApi: ReadOnlyGuardFs): FileFingerprint | null {
  try {
    const stats = fsApi.statSync(filePath)
    if (!stats.isFile()) {
      return null
    }
    const sha256 = createHash('sha256').update(fsApi.readFileSync(filePath)).digest('hex')
    return { mtimeMs: stats.mtimeMs, size: stats.size, sha256 }
  } catch {
    return null
  }
}

/** Captures HEAD, porcelain-z status, and dirty/untracked file fingerprints non-destructively. */
export function captureReadOnlyBaseline(
  root: string,
  options: CaptureReadOnlyBaselineOptions = {}
): ReadOnlyBaseline {
  const gitRunner = options.gitRunner ?? createDefaultGitRunner(options.gitBinary ?? 'git')
  const fsApi = options.fs ?? DEFAULT_FS

  let headOid: string | null = null
  try {
    const rawHead = runReadOnlyGit(gitRunner, ['rev-parse', '--verify', 'HEAD'], root).trim()
    headOid = rawHead.length > 0 ? rawHead : null
  } catch {
    headOid = null
  }

  const rawStatus = runReadOnlyGit(gitRunner, ['status', '--porcelain', '-z', '-uall'], root)
  const statusEntries = parseGitStatusPorcelainZ(rawStatus)
  const files: Record<string, FileFingerprint> = {}

  for (const entry of statusEntries) {
    const fingerprint = captureFileFingerprint(path.resolve(root, entry.path), fsApi)
    if (fingerprint !== null) {
      files[entry.path] = fingerprint
    }
  }
  return { root, headOid, statusEntries, files }
}

function fingerprintsMatch(
  before: FileFingerprint | undefined,
  after: FileFingerprint | undefined
): boolean {
  if (before === undefined && after === undefined) {
    return true
  }
  if (before === undefined || after === undefined) {
    return false
  }
  return before.size === after.size && before.sha256 === after.sha256
}

function normalizeRepoPath(candidate: string, root: string, platform: NodeJS.Platform): string {
  const isWin = platform === 'win32'
  const pathApi = isWin ? path.win32 : path.posix
  const preparedCandidate = isWin ? candidate.replaceAll('/', '\\') : candidate
  const preparedRoot = isWin ? root.replaceAll('/', '\\') : root
  const relative = pathApi.isAbsolute(preparedCandidate)
    ? pathApi.relative(preparedRoot, preparedCandidate)
    : pathApi.normalize(preparedCandidate)
  const normalized = relative.replaceAll('\\', '/').replace(/^\.\//, '')
  return isWin ? normalized.toLowerCase() : normalized
}

function hasRecordedWorkerWrite(
  recordedPaths: readonly string[],
  targetFile: string,
  root: string,
  platform: NodeJS.Platform
): boolean {
  const normalizedTarget = normalizeRepoPath(targetFile, root, platform)
  return recordedPaths.some(
    (recorded) => normalizeRepoPath(recorded, root, platform) === normalizedTarget
  )
}

/** Evaluates a read-only turn non-destructively and returns the required governance disposition. */
export function evaluateReadOnlyTurn(
  baseline: ReadOnlyBaseline,
  after: ReadOnlyBaseline,
  context: ReadOnlyTurnContext
): ReadOnlyTurnEvaluation {
  const headChanged = baseline.headOid !== after.headOid
  const beforeEntries = new Map(baseline.statusEntries.map((entry) => [entry.path, entry]))
  const afterEntries = new Map(after.statusEntries.map((entry) => [entry.path, entry]))
  const allPaths = new Set([
    ...beforeEntries.keys(),
    ...afterEntries.keys(),
    ...Object.keys(baseline.files),
    ...Object.keys(after.files)
  ])

  const changed = new Set<string>()
  for (const filePath of allPaths) {
    const beforeEntry = beforeEntries.get(filePath)
    const afterEntry = afterEntries.get(filePath)
    const beforeFp = Object.hasOwn(baseline.files, filePath) ? baseline.files[filePath] : undefined
    const afterFp = Object.hasOwn(after.files, filePath) ? after.files[filePath] : undefined
    const statusChanged =
      beforeEntry?.rawStatus !== afterEntry?.rawStatus ||
      beforeEntry?.origPath !== afterEntry?.origPath
    if (statusChanged || !fingerprintsMatch(beforeFp, afterFp)) {
      changed.add(filePath)
      if (afterEntry?.origPath && afterEntry.origPath !== beforeEntry?.origPath) {
        changed.add(afterEntry.origPath)
      }
      if (beforeEntry?.origPath && beforeEntry.origPath !== afterEntry?.origPath) {
        changed.add(beforeEntry.origPath)
      }
    }
  }

  const changedPaths = [...changed].sort((a, b) => a.localeCompare(b))
  if (!headChanged && changedPaths.length === 0) {
    return {
      verdict: 'clean',
      headChanged: false,
      changedPaths: [],
      disposition: { action: 'none' }
    }
  }

  if (context.placement === 'ephemeral-worktree') {
    return {
      verdict: 'violation',
      headChanged,
      changedPaths,
      disposition: { action: 'discard_worktree', status: 'failed', reason: 'read_only_violation' }
    }
  }

  const platform = context.platform ?? process.platform
  const evidence = context.evidence
  const singleFile = !headChanged && changedPaths.length === 1 ? changedPaths[0] : null
  if (
    singleFile !== null &&
    evidence !== undefined &&
    evidence.matchesPreTurnBaseline &&
    !evidence.hasConcurrentHumanEdit &&
    hasRecordedWorkerWrite(evidence.recordedWorkerWritePaths, singleFile, baseline.root, platform)
  ) {
    return {
      verdict: 'violation',
      headChanged: false,
      changedPaths,
      disposition: {
        action: 'surgical_restore_file',
        status: 'failed',
        reason: 'read_only_violation',
        file: singleFile
      }
    }
  }

  return {
    verdict: 'violation',
    headChanged,
    changedPaths,
    disposition: {
      action: 'require_human_approval',
      status: 'failed',
      reason: 'read_only_violation_unreverted',
      files: changedPaths
    }
  }
}
