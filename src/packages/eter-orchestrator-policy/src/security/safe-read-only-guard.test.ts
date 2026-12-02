import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  captureReadOnlyBaseline,
  evaluateReadOnlyTurn,
  parseGitStatusPorcelainZ
} from './safe-read-only-guard'
import type { GitCommandRunner, ReadOnlyBaseline, ReadOnlyGuardFs } from './safe-read-only-guard'

const SHA256_EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
const SHA256_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function runGit(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', shell: false, windowsHide: true })
}

function createStubFs(
  entries: Record<string, { content: string; mtimeMs: number }>
): ReadOnlyGuardFs {
  const normalized = new Map(
    Object.entries(entries).map(([filePath, meta]) => [path.resolve(filePath), meta])
  )
  return {
    statSync: (filePath) => {
      const hit = normalized.get(path.resolve(filePath))
      if (hit === undefined) {
        const error = new Error('ENOENT') as NodeJS.ErrnoException
        error.code = 'ENOENT'
        throw error
      }
      return {
        isFile: () => true,
        mtimeMs: hit.mtimeMs,
        size: Buffer.byteLength(hit.content, 'utf8')
      }
    },
    readFileSync: (filePath) => {
      const hit = normalized.get(path.resolve(filePath))
      if (hit === undefined) {
        const error = new Error('ENOENT') as NodeJS.ErrnoException
        error.code = 'ENOENT'
        throw error
      }
      return Buffer.from(hit.content, 'utf8')
    }
  }
}

function makeBaseline(overrides: Partial<ReadOnlyBaseline> = {}): ReadOnlyBaseline {
  return {
    root: 'C:\\repo',
    headOid: '1111111111111111111111111111111111111111',
    statusEntries: [],
    files: {},
    ...overrides
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('parseGitStatusPorcelainZ', () => {
  it('preserves leading spaces, spaces in paths, and rename/copy origPath entries', () => {
    const raw = [
      ' M src/my file.ts',
      'R  src/renamed.ts',
      'src/original.ts',
      '?? notes/todo.md',
      ''
    ].join('\0')

    const parsed = parseGitStatusPorcelainZ(raw)

    expect(parsed).toEqual([
      {
        path: 'notes/todo.md',
        origPath: null,
        indexStatus: '?',
        workTreeStatus: '?',
        rawStatus: '??'
      },
      {
        path: 'src/my file.ts',
        origPath: null,
        indexStatus: ' ',
        workTreeStatus: 'M',
        rawStatus: ' M'
      },
      {
        path: 'src/renamed.ts',
        origPath: 'src/original.ts',
        indexStatus: 'R',
        workTreeStatus: ' ',
        rawStatus: 'R '
      }
    ])
  })
})

describe('captureReadOnlyBaseline (real git repository)', () => {
  it('captures unborn and committed HEAD, dirty/untracked hashes, and mutation', () => {
    const repoDir = makeTempDir('eter-ro-git-')
    runGit(repoDir, ['init'])
    runGit(repoDir, ['config', 'user.email', 'eter-test@example.com'])
    runGit(repoDir, ['config', 'user.name', 'Eter Test'])
    runGit(repoDir, ['config', 'commit.gpgsign', 'false'])
    runGit(repoDir, ['config', 'core.autocrlf', 'false'])

    const unborn = captureReadOnlyBaseline(repoDir)
    expect(unborn.headOid).toBeNull()
    expect(unborn.statusEntries).toEqual([])
    expect(unborn.files).toEqual({})

    const trackedPath = path.join(repoDir, 'tracked.txt')
    writeFileSync(trackedPath, 'initial', 'utf8')
    runGit(repoDir, ['add', 'tracked.txt'])
    runGit(repoDir, ['commit', '-m', 'init'])
    const expectedHead = runGit(repoDir, ['rev-parse', 'HEAD']).trim()

    writeFileSync(trackedPath, 'abc', 'utf8')
    mkdirSync(path.join(repoDir, 'notes'), { recursive: true })
    writeFileSync(path.join(repoDir, 'notes', 'empty.txt'), '', 'utf8')

    const baseline = captureReadOnlyBaseline(repoDir)
    expect(baseline.headOid).toBe(expectedHead)
    expect(baseline.statusEntries.map((e) => [e.rawStatus, e.path])).toEqual([
      ['??', 'notes/empty.txt'],
      [' M', 'tracked.txt']
    ])
    expect(baseline.files['tracked.txt']).toMatchObject({ size: 3, sha256: SHA256_ABC })
    expect(baseline.files['tracked.txt'].mtimeMs).toBeGreaterThan(0)
    expect(baseline.files['notes/empty.txt']).toMatchObject({ size: 0, sha256: SHA256_EMPTY })

    const cleanAfter = captureReadOnlyBaseline(repoDir)
    const cleanEval = evaluateReadOnlyTurn(baseline, cleanAfter, {
      placement: 'ephemeral-worktree'
    })
    expect(cleanEval).toEqual({
      verdict: 'clean',
      headChanged: false,
      changedPaths: [],
      disposition: { action: 'none' }
    })

    writeFileSync(trackedPath, 'mutated-by-worker', 'utf8')
    const dirtyAfter = captureReadOnlyBaseline(repoDir)
    const violation = evaluateReadOnlyTurn(baseline, dirtyAfter, {
      placement: 'ephemeral-worktree'
    })
    expect(violation).toEqual({
      verdict: 'violation',
      headChanged: false,
      changedPaths: ['tracked.txt'],
      disposition: {
        action: 'discard_worktree',
        status: 'failed',
        reason: 'read_only_violation'
      }
    })
    expect(readFileSync(trackedPath, 'utf8')).toBe('mutated-by-worker')
  })
})

describe('evaluateReadOnlyTurn (dispositions and invariants)', () => {
  it('treats unchanged dirty content with updated mtimeMs as clean', () => {
    const before = makeBaseline({
      statusEntries: [
        { path: 'src/a.ts', origPath: null, indexStatus: ' ', workTreeStatus: 'M', rawStatus: ' M' }
      ],
      files: { 'src/a.ts': { mtimeMs: 1000, size: 3, sha256: SHA256_ABC } }
    })
    const after = makeBaseline({
      statusEntries: [
        { path: 'src/a.ts', origPath: null, indexStatus: ' ', workTreeStatus: 'M', rawStatus: ' M' }
      ],
      files: { 'src/a.ts': { mtimeMs: 2000, size: 3, sha256: SHA256_ABC } }
    })

    expect(evaluateReadOnlyTurn(before, after, { placement: 'shared-workspace' })).toEqual({
      verdict: 'clean',
      headChanged: false,
      changedPaths: [],
      disposition: { action: 'none' }
    })
  })

  it('allows single-file restore on shared-workspace only when all three gates hold', () => {
    const before = makeBaseline()
    const after = makeBaseline({
      statusEntries: [
        {
          path: 'src/app.ts',
          origPath: null,
          indexStatus: ' ',
          workTreeStatus: 'M',
          rawStatus: ' M'
        }
      ],
      files: { 'src/app.ts': { mtimeMs: 2000, size: 3, sha256: SHA256_ABC } }
    })

    const surgical = evaluateReadOnlyTurn(before, after, {
      placement: 'shared-workspace',
      platform: 'win32',
      evidence: {
        matchesPreTurnBaseline: true,
        recordedWorkerWritePaths: ['C:\\repo\\SRC\\APP.TS'],
        hasConcurrentHumanEdit: false
      }
    })
    expect(surgical).toEqual({
      verdict: 'violation',
      headChanged: false,
      changedPaths: ['src/app.ts'],
      disposition: {
        action: 'surgical_restore_file',
        status: 'failed',
        reason: 'read_only_violation',
        file: 'src/app.ts'
      }
    })

    const noBaselineMatch = evaluateReadOnlyTurn(before, after, {
      placement: 'shared-workspace',
      evidence: {
        matchesPreTurnBaseline: false,
        recordedWorkerWritePaths: ['src/app.ts'],
        hasConcurrentHumanEdit: false
      }
    })
    expect(noBaselineMatch.disposition).toEqual({
      action: 'require_human_approval',
      status: 'failed',
      reason: 'read_only_violation_unreverted',
      files: ['src/app.ts']
    })

    const noRecordedWrite = evaluateReadOnlyTurn(before, after, {
      placement: 'shared-workspace',
      evidence: {
        matchesPreTurnBaseline: true,
        recordedWorkerWritePaths: ['src/other.ts'],
        hasConcurrentHumanEdit: false
      }
    })
    expect(noRecordedWrite.disposition).toEqual({
      action: 'require_human_approval',
      status: 'failed',
      reason: 'read_only_violation_unreverted',
      files: ['src/app.ts']
    })

    const concurrentHuman = evaluateReadOnlyTurn(before, after, {
      placement: 'shared-workspace',
      evidence: {
        matchesPreTurnBaseline: true,
        recordedWorkerWritePaths: ['src/app.ts'],
        hasConcurrentHumanEdit: true
      }
    })
    expect(concurrentHuman.disposition).toEqual({
      action: 'require_human_approval',
      status: 'failed',
      reason: 'read_only_violation_unreverted',
      files: ['src/app.ts']
    })

    const missingEvidence = evaluateReadOnlyTurn(before, after, { placement: 'shared-workspace' })
    expect(missingEvidence.disposition).toEqual({
      action: 'require_human_approval',
      status: 'failed',
      reason: 'read_only_violation_unreverted',
      files: ['src/app.ts']
    })
  })

  it('requires human approval on shared-workspace when multiple files or HEAD change', () => {
    const before = makeBaseline()
    const multiFileAfter = makeBaseline({
      statusEntries: [
        {
          path: 'src/a.ts',
          origPath: null,
          indexStatus: ' ',
          workTreeStatus: 'M',
          rawStatus: ' M'
        },
        { path: 'src/b.ts', origPath: null, indexStatus: '?', workTreeStatus: '?', rawStatus: '??' }
      ],
      files: {
        'src/a.ts': { mtimeMs: 1, size: 3, sha256: SHA256_ABC },
        'src/b.ts': { mtimeMs: 1, size: 0, sha256: SHA256_EMPTY }
      }
    })

    const multiEval = evaluateReadOnlyTurn(before, multiFileAfter, {
      placement: 'shared-workspace',
      evidence: {
        matchesPreTurnBaseline: true,
        recordedWorkerWritePaths: ['src/a.ts', 'src/b.ts'],
        hasConcurrentHumanEdit: false
      }
    })
    expect(multiEval).toEqual({
      verdict: 'violation',
      headChanged: false,
      changedPaths: ['src/a.ts', 'src/b.ts'],
      disposition: {
        action: 'require_human_approval',
        status: 'failed',
        reason: 'read_only_violation_unreverted',
        files: ['src/a.ts', 'src/b.ts']
      }
    })

    const headMovedAfter = makeBaseline({ headOid: '2222222222222222222222222222222222222222' })
    const headEval = evaluateReadOnlyTurn(before, headMovedAfter, {
      placement: 'shared-workspace',
      evidence: {
        matchesPreTurnBaseline: true,
        recordedWorkerWritePaths: ['src/a.ts'],
        hasConcurrentHumanEdit: false
      }
    })
    expect(headEval).toEqual({
      verdict: 'violation',
      headChanged: true,
      changedPaths: [],
      disposition: {
        action: 'require_human_approval',
        status: 'failed',
        reason: 'read_only_violation_unreverted',
        files: []
      }
    })
  })

  it('never invokes destructive git commands (checkout, restore, reset, clean)', () => {
    const recordedCalls: (readonly string[])[] = []
    let turnStep = 0
    const root = path.resolve(os.tmpdir(), 'eter-stub-repo')

    const stubGitRunner: GitCommandRunner = (args) => {
      recordedCalls.push(args)
      if (args[0] === 'rev-parse') {
        return 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n'
      }
      if (args[0] === 'status') {
        return turnStep === 0 ? '' : ' M src/a.ts\0?? src/b.ts\0'
      }
      return ''
    }

    const stubFs = createStubFs({
      [path.join(root, 'src', 'a.ts')]: { content: 'abc', mtimeMs: 100 },
      [path.join(root, 'src', 'b.ts')]: { content: '', mtimeMs: 100 }
    })

    const before = captureReadOnlyBaseline(root, { gitRunner: stubGitRunner, fs: stubFs })
    turnStep = 1
    const after = captureReadOnlyBaseline(root, { gitRunner: stubGitRunner, fs: stubFs })

    const ephemeralEval = evaluateReadOnlyTurn(before, after, { placement: 'ephemeral-worktree' })
    const sharedEval = evaluateReadOnlyTurn(before, after, { placement: 'shared-workspace' })

    expect(ephemeralEval.verdict).toBe('violation')
    expect(sharedEval.verdict).toBe('violation')
    expect(recordedCalls.length).toBeGreaterThan(0)

    const forbiddenSubcommands = new Set(['checkout', 'restore', 'reset', 'clean'])
    for (const args of recordedCalls) {
      expect(forbiddenSubcommands.has(args[0] ?? '')).toBe(false)
      expect(args.join(' ')).not.toContain('checkout -- .')
      expect(args.join(' ')).not.toContain('restore .')
      expect(args.join(' ')).not.toContain('reset --hard')
      expect(args.join(' ')).not.toContain('clean')
    }
  })
})
