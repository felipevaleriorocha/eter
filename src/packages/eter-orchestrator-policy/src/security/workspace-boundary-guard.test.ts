import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  WorkspaceBoundaryGuard,
  checkWorkspaceBoundary,
  validateWorkerCwd
} from './workspace-boundary-guard'
import type { WorkspaceBoundaryFs } from './workspace-boundary-guard'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeErrno(code: string): NodeJS.ErrnoException {
  const error = new Error(`Stub fs error: ${code}`) as NodeJS.ErrnoException
  error.code = code
  return error
}

function createWinStubFs(entries: Record<string, string>): WorkspaceBoundaryFs {
  const lowered = new Map(Object.entries(entries).map(([k, v]) => [k.toLowerCase(), v]))
  return {
    realpathNative: (targetPath) => {
      const hit = lowered.get(targetPath.toLowerCase())
      if (hit === undefined) {
        throw makeErrno('ENOENT')
      }
      return hit
    }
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

describe('WorkspaceBoundaryGuard (real filesystem)', () => {
  it('allows valid files inside root and non-protected dotfiles', () => {
    const base = makeTempDir('eter-boundary-')
    const root = path.join(base, 'repo')
    const srcDir = path.join(root, 'src')
    mkdirSync(srcDir, { recursive: true })
    writeFileSync(path.join(srcDir, 'index.ts'), 'export const ok = true\n', 'utf8')
    writeFileSync(path.join(root, '.gitignore'), 'dist/\n', 'utf8')

    const guard = new WorkspaceBoundaryGuard(root)

    const existing = guard.checkPath('src/index.ts')
    expect(existing.allowed).toBe(true)
    if (existing.allowed) {
      expect(existing.relativePath).toBe('src/index.ts')
    }

    const futureFile = guard.checkPath('src/new-dir/future.ts')
    expect(futureFile.allowed).toBe(true)
    if (futureFile.allowed) {
      expect(futureFile.relativePath).toBe('src/new-dir/future.ts')
    }

    const viaNestedCwd = guard.checkPath('../.gitignore', srcDir)
    expect(viaNestedCwd.allowed).toBe(true)
    if (viaNestedCwd.allowed) {
      expect(viaNestedCwd.relativePath).toBe('.gitignore')
    }

    const githubWorkflow = guard.checkPath('.github/workflows/ci.yml')
    expect(githubWorkflow.allowed).toBe(true)
  })

  it('denies sibling prefix collision and parent traversal outside root', () => {
    const base = makeTempDir('eter-prefix-')
    const root = path.join(base, 'repo')
    const evilSibling = path.join(base, 'repo-evil')
    mkdirSync(root, { recursive: true })
    mkdirSync(evilSibling, { recursive: true })
    writeFileSync(path.join(evilSibling, 'secret.txt'), 'nope\n', 'utf8')

    const guard = new WorkspaceBoundaryGuard(root)

    const prefixResult = guard.checkPath(path.join(evilSibling, 'secret.txt'))
    expect(prefixResult.allowed).toBe(false)
    if (!prefixResult.allowed) {
      expect(prefixResult.reason).toBe('outside_root')
    }

    const traversalResult = guard.checkPath('../repo-evil/secret.txt')
    expect(traversalResult.allowed).toBe(false)
    if (!traversalResult.allowed) {
      expect(traversalResult.reason).toBe('outside_root')
    }
  })

  it('catches junction/symlink escapes for existing, missing, and dot-dot paths', () => {
    const base = makeTempDir('eter-link-')
    const root = path.join(base, 'repo')
    const outside = path.join(base, 'outside')
    const outsideNested = path.join(outside, 'nested')
    mkdirSync(root, { recursive: true })
    mkdirSync(outsideNested, { recursive: true })
    writeFileSync(path.join(outsideNested, 'secret.txt'), 'secret\n', 'utf8')
    writeFileSync(path.join(outside, 'sibling.txt'), 'sibling\n', 'utf8')

    const linkPath = path.join(root, 'escape-link')
    const linkType = process.platform === 'win32' ? 'junction' : 'dir'
    symlinkSync(outsideNested, linkPath, linkType)

    const guard = new WorkspaceBoundaryGuard(root)

    const existingThroughLink = guard.checkPath('escape-link/secret.txt')
    expect(existingThroughLink.allowed).toBe(false)
    if (!existingThroughLink.allowed) {
      expect(existingThroughLink.reason).toBe('escape_via_link')
    }

    const missingThroughLink = guard.checkPath('escape-link/new-folder/not-yet-created.ts')
    expect(missingThroughLink.allowed).toBe(false)
    if (!missingThroughLink.allowed) {
      expect(missingThroughLink.reason).toBe('escape_via_link')
    }

    const dotDotAfterLink = guard.checkPath('escape-link/../sibling.txt')
    expect(dotDotAfterLink.allowed).toBe(false)
    if (!dotDotAfterLink.allowed) {
      expect(dotDotAfterLink.reason).toBe('escape_via_link')
    }

    const linkedCwd = validateWorkerCwd(root, linkPath)
    expect(linkedCwd.allowed).toBe(false)
    if (!linkedCwd.allowed) {
      expect(linkedCwd.reason).toBe('escape_via_link')
    }
  })

  it('denies .git dir/gitfile, .git/hooks, .husky, orca.yaml, and linked hooks', () => {
    const base = makeTempDir('eter-protected-')
    const repoRoot = path.join(base, 'repo')
    const worktreeRoot = path.join(base, 'worktree')
    mkdirSync(path.join(repoRoot, '.git', 'hooks'), { recursive: true })
    mkdirSync(path.join(repoRoot, '.husky'), { recursive: true })
    mkdirSync(worktreeRoot, { recursive: true })
    writeFileSync(path.join(repoRoot, 'orca.yaml'), 'name: eter\n', 'utf8')
    writeFileSync(path.join(worktreeRoot, '.git'), 'gitdir: ../repo/.git/worktrees/wt\n', 'utf8')

    const linkToHooks = path.join(repoRoot, 'hooks-alias')
    const linkType = process.platform === 'win32' ? 'junction' : 'dir'
    symlinkSync(path.join(repoRoot, '.git', 'hooks'), linkToHooks, linkType)

    const repoGuard = new WorkspaceBoundaryGuard(repoRoot)
    const deniedInRepo = [
      '.git',
      '.git/config',
      '.git/hooks',
      '.git/hooks/pre-commit',
      '.GIT/HOOKS/post-checkout',
      '.husky',
      '.husky/pre-commit',
      'orca.yaml',
      'ORCA.YAML',
      'hooks-alias/pre-commit'
    ]
    for (const candidate of deniedInRepo) {
      const result = repoGuard.checkPath(candidate)
      expect(result.allowed).toBe(false)
      if (!result.allowed) {
        expect(result.reason).toBe('protected_path')
      }
    }

    const gitfileResult = checkWorkspaceBoundary(worktreeRoot, '.git')
    expect(gitfileResult.allowed).toBe(false)
    if (!gitfileResult.allowed) {
      expect(gitfileResult.reason).toBe('protected_path')
    }
  })

  it('validates worker cwd against root, subdirs, outside paths, and .git', () => {
    const base = makeTempDir('eter-cwd-')
    const root = path.join(base, 'repo')
    const subDir = path.join(root, 'packages', 'policy')
    mkdirSync(subDir, { recursive: true })
    mkdirSync(path.join(root, '.git'), { recursive: true })

    expect(validateWorkerCwd(root, root).allowed).toBe(true)
    expect(validateWorkerCwd(root, subDir).allowed).toBe(true)

    const gitCwd = validateWorkerCwd(root, path.join(root, '.git'))
    expect(gitCwd.allowed).toBe(false)
    if (!gitCwd.allowed) {
      expect(gitCwd.reason).toBe('protected_path')
    }

    const parentCwd = validateWorkerCwd(root, base)
    expect(parentCwd.allowed).toBe(false)
    if (!parentCwd.allowed) {
      expect(parentCwd.reason).toBe('outside_root')
    }

    const emptyCwd = validateWorkerCwd(root, '   ')
    expect(emptyCwd.allowed).toBe(false)
    if (!emptyCwd.allowed) {
      expect(emptyCwd.reason).toBe('invalid_path')
    }
  })
})

describe('WorkspaceBoundaryGuard (win32 normalization and edge cases)', () => {
  it('handles C:/repo vs C:/repo-evil, mixed-case drives, slashes, and \\\\?\\', () => {
    const stubFs = createWinStubFs({
      'C:\\repo': 'C:\\Repo',
      'C:\\repo\\src': 'C:\\Repo\\src',
      'C:\\repo-evil': 'C:\\repo-evil'
    })
    const guard = new WorkspaceBoundaryGuard('C:/repo/', { platform: 'win32', fs: stubFs })

    const mixedDrive = guard.checkPath('c:\\REPO\\src\\new-file.ts')
    expect(mixedDrive.allowed).toBe(true)
    if (mixedDrive.allowed) {
      expect(mixedDrive.relativePath).toBe('src/new-file.ts')
    }

    const extendedPrefix = guard.checkPath('\\\\?\\c:\\Repo\\src\\a.ts')
    expect(extendedPrefix.allowed).toBe(true)
    if (extendedPrefix.allowed) {
      expect(extendedPrefix.relativePath).toBe('src/a.ts')
    }

    const prefixEvil = guard.checkPath('C:/repo-evil/a.ts')
    expect(prefixEvil.allowed).toBe(false)
    if (!prefixEvil.allowed) {
      expect(prefixEvil.reason).toBe('outside_root')
    }

    const otherDrive = guard.checkPath('D:\\repo\\src\\a.ts')
    expect(otherDrive.allowed).toBe(false)
    if (!otherDrive.allowed) {
      expect(otherDrive.reason).toBe('outside_root')
    }

    const dotDotEscape = guard.checkPath('\\\\?\\C:\\repo\\src\\..\\..\\repo-evil\\a.ts')
    expect(dotDotEscape.allowed).toBe(false)
    if (!dotDotEscape.allowed) {
      expect(dotDotEscape.reason).toBe('outside_root')
    }
  })

  it('handles UNC and \\\\?\\UNC paths with separator boundaries', () => {
    const stubFs = createWinStubFs({
      '\\\\server\\share\\repo': '\\\\server\\share\\repo',
      '\\\\server\\share\\repo-evil': '\\\\server\\share\\repo-evil'
    })
    const guard = new WorkspaceBoundaryGuard('\\\\server\\share\\repo\\', {
      platform: 'win32',
      fs: stubFs
    })

    const insideUnc = guard.checkPath('\\\\?\\UNC\\SERVER\\Share\\Repo\\src\\index.ts')
    expect(insideUnc.allowed).toBe(true)
    if (insideUnc.allowed) {
      expect(insideUnc.relativePath).toBe('src/index.ts')
    }

    const siblingUnc = guard.checkPath('\\\\server\\share\\repo-evil\\index.ts')
    expect(siblingUnc.allowed).toBe(false)
    if (!siblingUnc.allowed) {
      expect(siblingUnc.reason).toBe('outside_root')
    }
  })

  it('blocks trailing dots/spaces, ADS, NUL bytes, drive-relative, and dangling links', () => {
    const stubFs: WorkspaceBoundaryFs = {
      realpathNative: (targetPath) => {
        if (targetPath.toLowerCase() === 'c:\\repo') {
          return 'C:\\repo'
        }
        throw makeErrno('ENOENT')
      },
      lstatSync: (targetPath) => ({
        isSymbolicLink: () => targetPath.toLowerCase() === 'c:\\repo\\dangling'
      }),
      readlinkSync: () => '\\\\?\\C:\\outside\\missing'
    }
    const guard = new WorkspaceBoundaryGuard('C:\\repo', { platform: 'win32', fs: stubFs })

    const trailingDotGit = guard.checkPath('.git./hooks/pre-commit')
    expect(trailingDotGit.allowed).toBe(false)
    if (!trailingDotGit.allowed) {
      expect(trailingDotGit.reason).toBe('protected_path')
    }

    const trailingSpaceOrca = guard.checkPath('orca.yaml ')
    expect(trailingSpaceOrca.allowed).toBe(false)
    if (!trailingSpaceOrca.allowed) {
      expect(trailingSpaceOrca.reason).toBe('protected_path')
    }

    for (const invalid of [
      '',
      'src/a\0b.ts',
      'C:relative.ts',
      'orca.yaml::$DATA',
      '\\\\.\\PhysicalDrive0'
    ]) {
      const res = guard.checkPath(invalid)
      expect(res.allowed).toBe(false)
      if (!res.allowed) {
        expect(res.reason).toBe('invalid_path')
      }
    }

    const danglingEscape = guard.checkPath('dangling/future.txt')
    expect(danglingEscape.allowed).toBe(false)
    if (!danglingEscape.allowed) {
      expect(danglingEscape.reason).toBe('escape_via_link')
    }

    const invalidRoot = checkWorkspaceBoundary('', 'src/a.ts', { platform: 'win32', fs: stubFs })
    expect(invalidRoot.allowed).toBe(false)
    if (!invalidRoot.allowed) {
      expect(invalidRoot.reason).toBe('invalid_path')
    }
  })
})
