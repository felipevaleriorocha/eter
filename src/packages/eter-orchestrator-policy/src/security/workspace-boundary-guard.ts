import { lstatSync, readlinkSync, realpathSync } from 'node:fs'
import path from 'node:path'

export type BoundaryDenialReason =
  | 'outside_root'
  | 'protected_path'
  | 'escape_via_link'
  | 'invalid_path'

export type WorkspaceBoundaryResult =
  | { allowed: true; canonicalPath: string; relativePath: string }
  | { allowed: false; reason: BoundaryDenialReason; detail: string }

export type WorkspaceBoundaryFs = {
  realpathNative: (targetPath: string) => string
  lstatSync?: (targetPath: string) => { isSymbolicLink: () => boolean }
  readlinkSync?: (targetPath: string) => string
}

export type WorkspaceBoundaryOptions = {
  platform?: NodeJS.Platform
  protectedPaths?: readonly string[]
  fs?: WorkspaceBoundaryFs
}

type PathApi = typeof path.win32 | typeof path.posix
type ResolveCtx = { platform: NodeJS.Platform; fsApi: WorkspaceBoundaryFs; pathApi: PathApi }
type CanonicalResult =
  | { ok: true; value: string }
  | { ok: false; reason: 'invalid_path' | 'escape_via_link'; detail: string }

const DEFAULT_PROTECTED: readonly string[] = ['.git', '.husky', 'orca.yaml']
const ANY_DEPTH = new Set(['.git', '.husky'])
const MAX_SYMLINK_HOPS = 40
const UNC_RE = /^\\\\[^\\]+\\[^\\]+/
const DRIVE_RE = /^[A-Za-z]:\\/
const DEFAULT_FS: WorkspaceBoundaryFs = {
  realpathNative: (p) => realpathSync.native(p),
  lstatSync: (p) => lstatSync(p),
  readlinkSync: (p) => readlinkSync(p, 'utf8')
}

function deny(reason: BoundaryDenialReason, detail: string): WorkspaceBoundaryResult {
  return { allowed: false, reason, detail }
}

function stripExtendedPrefix(winPath: string): string | null {
  if (winPath.startsWith('\\\\.\\')) {
    return null
  }
  if (/^\\\\\?\\unc\\/i.test(winPath)) {
    const unc = `\\\\${winPath.slice(8)}`
    return UNC_RE.test(unc) ? unc : null
  }
  if (winPath.startsWith('\\\\?\\')) {
    return winPath.length > 4 ? winPath.slice(4) : null
  }
  return winPath
}

function validateRawInput(input: string, platform: NodeJS.Platform): string | null {
  if (typeof input !== 'string' || input.trim().length === 0 || input.includes('\0')) {
    return null
  }
  if (platform !== 'win32') {
    return input
  }
  const v = stripExtendedPrefix(input.replaceAll('/', '\\'))
  const invalidWin =
    v === null ||
    /^[A-Za-z]:(?![\\])/.test(v) ||
    (DRIVE_RE.test(v) ? v.slice(2) : v).includes(':') ||
    (v.startsWith('\\\\') && !UNC_RE.test(v))
  return invalidWin ? null : v
}

function normalizeCanonical(input: string, platform: NodeJS.Platform): string {
  if (platform !== 'win32') {
    const norm = path.posix.normalize(input)
    return norm === '/' ? '/' : norm.replace(/\/+$/, '')
  }
  const winPath = input.replaceAll('/', '\\')
  const norm = path.win32.normalize(stripExtendedPrefix(winPath) ?? winPath)
  if (/^[A-Za-z]:\\+$/.test(norm)) {
    return `${norm[0].toUpperCase()}:\\`
  }
  const cased = DRIVE_RE.test(norm) ? `${norm[0].toUpperCase()}${norm.slice(1)}` : norm
  return cased.replace(/\\+$/, '')
}

function readDanglingTarget(current: string, ctx: ResolveCtx): string | null {
  const { lstatSync: lstat, readlinkSync: readlink } = ctx.fsApi
  if (!lstat || !readlink) {
    return null
  }
  try {
    const raw = lstat(current).isSymbolicLink() ? readlink(current) : null
    return raw !== null && ctx.platform === 'win32'
      ? stripExtendedPrefix(raw.replaceAll('/', '\\'))
      : raw
  } catch {
    return null
  }
}

function canonicalizeNoDotDot(targetPath: string, ctx: ResolveCtx, hops = 0): CanonicalResult {
  if (hops > MAX_SYMLINK_HOPS) {
    return { ok: false, reason: 'escape_via_link', detail: 'Too many symbolic link hops' }
  }
  let current = normalizeCanonical(targetPath, ctx.platform)
  const tail: string[] = []
  while (true) {
    try {
      const base = normalizeCanonical(ctx.fsApi.realpathNative(current), ctx.platform)
      const joined = ctx.pathApi.join(base, ...tail)
      return { ok: true, value: normalizeCanonical(joined, ctx.platform) }
    } catch (error) {
      const errObj = error && typeof error === 'object' ? (error as { code?: unknown }) : null
      const code = typeof errObj?.code === 'string' ? errObj.code : null
      if (code === 'ELOOP') {
        return { ok: false, reason: 'escape_via_link', detail: 'Circular symbolic link' }
      }
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        return { ok: false, reason: 'invalid_path', detail: `Realpath error (${code ?? 'err'})` }
      }
      const linkTarget = readDanglingTarget(current, ctx)
      if (linkTarget !== null) {
        const next = ctx.pathApi.isAbsolute(linkTarget)
          ? linkTarget
          : ctx.pathApi.join(ctx.pathApi.dirname(current), linkTarget)
        return canonicalizePath(ctx.pathApi.join(next, ...tail), ctx, hops + 1)
      }
      const parent = normalizeCanonical(ctx.pathApi.dirname(current), ctx.platform)
      const base = ctx.pathApi.basename(current)
      if (parent === current || base.length === 0) {
        const joined = ctx.pathApi.join(current, ...tail)
        return { ok: true, value: normalizeCanonical(joined, ctx.platform) }
      }
      tail.unshift(base)
      current = parent
    }
  }
}

function canonicalizePath(rawAbsolute: string, ctx: ResolveCtx, hops = 0): CanonicalResult {
  const rootPrefix = ctx.pathApi.parse(rawAbsolute).root
  if (rootPrefix.length === 0) {
    return { ok: false, reason: 'invalid_path', detail: 'Expected an absolute path' }
  }
  const segs = rawAbsolute
    .slice(rootPrefix.length)
    .split(ctx.platform === 'win32' ? /[\\/]+/ : /\/+/)
    .filter((seg) => seg.length > 0 && seg !== '.')
  if (!segs.includes('..')) {
    return canonicalizeNoDotDot(rawAbsolute, ctx, hops)
  }
  let current = rootPrefix
  for (const seg of segs) {
    if (seg === '..') {
      const resolved = canonicalizeNoDotDot(current, ctx, hops)
      if (!resolved.ok) {
        return resolved
      }
      current = ctx.pathApi.dirname(resolved.value)
    } else {
      current = ctx.pathApi.join(current, seg)
    }
  }
  return canonicalizeNoDotDot(current, ctx, hops)
}

function relInside(root: string, target: string, platform: NodeJS.Platform): string | null {
  const isWin = platform === 'win32'
  const sep = isWin ? '\\' : '/'
  const [rootCmp, targetCmp] = isWin ? [root.toLowerCase(), target.toLowerCase()] : [root, target]
  if (targetCmp === rootCmp) {
    return ''
  }
  const prefix = rootCmp.endsWith(sep) ? rootCmp : `${rootCmp}${sep}`
  if (!targetCmp.startsWith(prefix)) {
    return null
  }
  const rel = target.slice(prefix.length)
  return isWin ? rel.replaceAll('\\', '/') : rel
}

function findProtectedMatch(
  relativePath: string,
  protectedPaths: readonly string[],
  platform: NodeJS.Platform
): string | null {
  const norm = (s: string): string =>
    platform === 'win32' ? s.toLowerCase().replace(/[. ]+$/, '') : s.toLowerCase()
  const split = (raw: string): string[] =>
    raw.replaceAll('\\', '/').split('/').filter(Boolean).map(norm)
  const segs = split(relativePath)
  if (segs.length === 0) {
    return null
  }
  for (const entry of protectedPaths) {
    const eSegs = split(entry)
    if (eSegs.length === 0 || segs.length < eSegs.length) {
      continue
    }
    if (
      eSegs.every((seg, i) => segs[i] === seg) ||
      (eSegs.length === 1 && ANY_DEPTH.has(eSegs[0]) && segs.includes(eSegs[0]))
    ) {
      return entry
    }
  }
  return null
}

function resolveCandidate(target: string, baseDir: string, ctx: ResolveCtx): string {
  if (!ctx.pathApi.isAbsolute(target)) {
    const sep = ctx.platform === 'win32' ? '\\' : '/'
    return baseDir.endsWith(sep) ? `${baseDir}${target}` : `${baseDir}${sep}${target}`
  }
  if (ctx.platform === 'win32' && target.startsWith('\\') && !target.startsWith('\\\\')) {
    const drive = /^[A-Za-z]:/.exec(baseDir)
    return drive ? `${drive[0]}${target}` : target
  }
  return target
}

/** Guards path and worker cwd access against root escape, link escapes, and protected paths. */
export class WorkspaceBoundaryGuard {
  private readonly ctx: ResolveCtx
  private readonly protectedPaths: readonly string[]
  private readonly rootState:
    | { ok: true; canonicalRoot: string; normalizedRawRoot: string }
    | { ok: false; reason: 'invalid_path' | 'escape_via_link'; detail: string }

  constructor(worktreeRoot: string, options: WorkspaceBoundaryOptions = {}) {
    const platform = options.platform ?? process.platform
    const pathApi = platform === 'win32' ? path.win32 : path.posix
    this.ctx = { platform, fsApi: options.fs ?? DEFAULT_FS, pathApi }
    this.protectedPaths = options.protectedPaths ?? DEFAULT_PROTECTED
    const cleanRoot = validateRawInput(worktreeRoot, platform)
    if (cleanRoot === null) {
      this.rootState = { ok: false, reason: 'invalid_path', detail: 'Invalid worktree root path' }
      return
    }
    const absRoot = pathApi.isAbsolute(cleanRoot) ? cleanRoot : pathApi.resolve(cleanRoot)
    const canonical = canonicalizePath(absRoot, this.ctx)
    this.rootState = canonical.ok
      ? {
          ok: true,
          canonicalRoot: normalizeCanonical(canonical.value, platform),
          normalizedRawRoot: normalizeCanonical(pathApi.normalize(absRoot), platform)
        }
      : canonical
  }

  getCanonicalRoot(): string | null {
    return this.rootState.ok ? this.rootState.canonicalRoot : null
  }

  checkPath(targetPath: string, cwd?: string): WorkspaceBoundaryResult {
    if (!this.rootState.ok) {
      return deny(this.rootState.reason, this.rootState.detail)
    }
    const { canonicalRoot, normalizedRawRoot } = this.rootState
    const { platform, pathApi } = this.ctx
    const cleanTarget = validateRawInput(targetPath, platform)
    if (cleanTarget === null) {
      return deny('invalid_path', `Invalid target path "${targetPath}"`)
    }
    const cleanCwd = cwd === undefined ? null : validateRawInput(cwd, platform)
    if (cwd !== undefined && cleanCwd === null) {
      return deny('invalid_path', `Invalid cwd "${cwd}"`)
    }
    const baseDir =
      cleanCwd === null ? canonicalRoot : resolveCandidate(cleanCwd, canonicalRoot, this.ctx)
    const rawCandidate = resolveCandidate(cleanTarget, baseDir, this.ctx)
    const lexical = normalizeCanonical(pathApi.normalize(rawCandidate), platform)
    const lexicallyInside =
      relInside(canonicalRoot, lexical, platform) !== null ||
      relInside(normalizedRawRoot, lexical, platform) !== null
    const canonical = canonicalizePath(rawCandidate, this.ctx)
    if (!canonical.ok) {
      return deny(canonical.reason, canonical.detail)
    }
    const canonicalTarget = normalizeCanonical(canonical.value, platform)
    const relativePath = relInside(canonicalRoot, canonicalTarget, platform)
    if (relativePath === null) {
      return lexicallyInside
        ? deny('escape_via_link', `Path "${targetPath}" escapes root via link or junction`)
        : deny('outside_root', `Path "${targetPath}" is outside worktree root`)
    }
    const match = findProtectedMatch(relativePath, this.protectedPaths, platform)
    if (match !== null) {
      return deny('protected_path', `Path "${targetPath}" targets protected "${match}"`)
    }
    return { allowed: true, canonicalPath: canonicalTarget, relativePath }
  }

  validateCwd(cwd: string): WorkspaceBoundaryResult {
    return this.checkPath(cwd)
  }
}

export function checkWorkspaceBoundary(
  worktreeRoot: string,
  targetPath: string,
  options: WorkspaceBoundaryOptions & { cwd?: string } = {}
): WorkspaceBoundaryResult {
  const { cwd, ...guardOptions } = options
  return new WorkspaceBoundaryGuard(worktreeRoot, guardOptions).checkPath(targetPath, cwd)
}

export function validateWorkerCwd(
  worktreeRoot: string,
  cwd: string,
  options: WorkspaceBoundaryOptions = {}
): WorkspaceBoundaryResult {
  return new WorkspaceBoundaryGuard(worktreeRoot, options).validateCwd(cwd)
}
