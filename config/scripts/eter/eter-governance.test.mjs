import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applyBrandOverlay } from './apply-brand-overlay.mjs'
import { checkUpstreamSeams } from './check-upstream-seams.mjs'

const REPO_ROOT = resolve(import.meta.dirname, '../../..')
const tempDirs = []

function makeTempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

function initTempRepo(root) {
  git(root, ['init', '--quiet', '-b', 'main'])
  git(root, ['config', 'user.email', 'eter-test@example.com'])
  git(root, ['config', 'user.name', 'Eter Test'])
}

function seedUpstreamBrandFiles(root) {
  mkdirSync(join(root, 'config'), { recursive: true })
  cpSync(
    join(REPO_ROOT, 'config/eter-brand-overlay.json'),
    join(root, 'config/eter-brand-overlay.json')
  )
  mkdirSync(join(root, 'src/renderer/src/i18n/locales'), { recursive: true })
  const overlay = JSON.parse(readFileSync(join(root, 'config/eter-brand-overlay.json'), 'utf8'))
  for (const file of overlay.locales.files) {
    writeFileSync(
      join(root, overlay.locales.dir, file),
      `${JSON.stringify({ app: { title: 'Orca', nested: ['Run Orca locally'] } }, null, 2)}\n`,
      'utf8'
    )
  }
  writeFileSync(join(root, 'package.json'), `${JSON.stringify({ name: 'orca' }, null, 2)}\n`)
  mkdirSync(join(root, 'src/renderer/src/assets'), { recursive: true })
  writeFileSync(join(root, 'src/renderer/index.html'), '<title>Orca</title>\n')
  writeFileSync(join(root, 'src/renderer/popout.html'), '<title>Orca Agent Dashboard</title>\n')
  writeFileSync(join(root, 'src/renderer/space.html'), '<title>Orca Space Beta</title>\n')
  writeFileSync(join(root, 'src/renderer/web-index.html'), '<title>Orca Web</title>\n')
  mkdirSync(join(root, 'src/main/startup/profile-startup'), { recursive: true })
  writeFileSync(
    join(root, 'src/main/startup/profile-startup/dev-instance-identity.ts'),
    "const BASE_APP_NAME = 'Orca'\nconst BASE_APP_USER_MODEL_ID = 'com.stablyai.orca'\n"
  )
  writeFileSync(
    join(root, 'config/electron-builder.config.cjs'),
    [
      "const appId = 'com.stablyai.orca'",
      "  productName: 'Orca',",
      "    owner: 'stablyai',",
      "    repo: devChannelRepo ?? 'orca',"
    ].join('\n')
  )
  mkdirSync(join(root, '.github/workflows'), { recursive: true })
  writeFileSync(
    join(root, '.github/workflows/pr.yml'),
    'tar -xOf - ./opt/Orca/resources/package-type\n'
  )
  mkdirSync(join(root, 'resources/linux/packaging'), { recursive: true })
  writeFileSync(
    join(root, 'resources/linux/packaging/after-install.sh'),
    [
      'for candidate in /opt/Orca/resources/bin/orca-ide /opt/orca-ide/resources/bin/orca-ide; do',
      'for dir in /opt/Orca /opt/orca-ide /opt/orca; do'
    ].join('\n')
  )
  writeFileSync(
    join(root, 'resources/linux/packaging/after-remove.sh'),
    '    /opt/Orca/*|/opt/orca-ide/*|/opt/orca/*)\n'
  )
  mkdirSync(join(root, 'src/shared/settings'), { recursive: true })
  writeFileSync(
    join(root, 'src/shared/settings/default-global-settings.ts'),
    [
      "    theme: 'system',",
      '    showTasksButton: true,',
      '    showAutomationsButton: true,',
      '    showMobileButton: true,'
    ].join('\n')
  )
  writeFileSync(
    join(root, 'src/renderer/src/assets/main.css'),
    [
      '  --background: #0a0a0a;',
      '  --editor-surface: #1e1e1e;',
      '  --foreground: #f0f0f0;',
      '  --card: #171717;',
      '  --card-foreground: #f0f0f0;',
      '  --popover: #171717;',
      '  --popover-foreground: #f0f0f0;',
      '  --dialog-surface: rgba(23, 23, 23, 0.96);',
      '  --primary: #e5e5e5;',
      '  --primary-foreground: #171717;',
      '  --secondary: #262626;',
      '  --secondary-foreground: #f0f0f0;',
      '  --muted: #262626;',
      '  --muted-foreground: #acacac;',
      '  --accent: #404040;',
      '  --accent-foreground: #f0f0f0;',
      '  --border: rgb(255 255 255 / 0.07);',
      '  --input: rgb(255 255 255 / 0.15);',
      '  --ring: #737373;',
      '  --worktree-sidebar: #2a2a2a;',
      '  --worktree-sidebar-foreground: #f0f0f0;',
      '  --worktree-sidebar-accent: #353535;',
      '  --worktree-sidebar-accent-foreground: #f0f0f0;',
      '  --worktree-sidebar-border: rgb(255 255 255 / 0.07);',
      '  --worktree-sidebar-ring: #737373;',
      '  --sidebar: #171717;',
      '  --sidebar-foreground: #f0f0f0;',
      '  --sidebar-primary: #1447e6;',
      '  --sidebar-primary-foreground: #f0f0f0;',
      '  --sidebar-accent: #262626;',
      '  --sidebar-accent-foreground: #f0f0f0;',
      '  --sidebar-border: rgb(255 255 255 / 0.07);',
      '  --sidebar-ring: #525252;'
    ].join('\n')
  )
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('Éter fork governance (brand overlay + seam guard)', () => {
  it('applies brand overlay deterministically and passes idempotency check', () => {
    const root = makeTempDir('eter-brand-idempotent-')
    seedUpstreamBrandFiles(root)

    const first = applyBrandOverlay({ root })
    expect(first.ok).toBe(true)
    expect(first.unmatchedRules).toEqual([])
    expect(first.updatedFiles.length).toBeGreaterThanOrEqual(18)

    const checkAfterFirst = applyBrandOverlay({ root, check: true })
    expect(checkAfterFirst.ok).toBe(true)
    expect(checkAfterFirst.updatedFiles).toEqual([])

    const second = applyBrandOverlay({ root })
    expect(second.ok).toBe(true)
    expect(second.updatedFiles).toEqual([])
  })

  it('survives simulated upstream locale merge with zero conflicts and passes seam guard', () => {
    const root = makeTempDir('eter-upstream-dry-run-')
    initTempRepo(root)
    seedUpstreamBrandFiles(root)
    git(root, ['add', '-A'])
    git(root, ['commit', '--quiet', '-m', 'upstream base'])
    const upstreamBase = git(root, ['rev-parse', 'HEAD'])

    // Upstream adds new i18n keys mentioning Orca on a separate branch.
    git(root, ['checkout', '--quiet', '-b', 'upstream-update'])
    writeFileSync(
      join(root, 'src/renderer/src/i18n/locales/en.json'),
      `${JSON.stringify({ app: { title: 'Orca', nested: ['Run Orca locally'], freshKey: 'Orca cloud ready' } }, null, 2)}\n`
    )
    writeFileSync(
      join(root, 'src/renderer/src/i18n/locales/pt.json'),
      `${JSON.stringify({ app: { title: 'Orca', nested: ['Run Orca locally'], freshKey: 'Orca nuvem pronto' } }, null, 2)}\n`
    )
    git(root, ['add', '-A'])
    git(root, ['commit', '--quiet', '-m', 'upstream new locale keys'])
    const updatedUpstream = git(root, ['rev-parse', 'HEAD'])

    // Éter applies brand overlay + isolated policy file on main.
    git(root, ['checkout', '--quiet', 'main'])
    expect(applyBrandOverlay({ root }).ok).toBe(true)
    mkdirSync(join(root, 'src/packages/eter-orchestrator-policy/src'), { recursive: true })
    writeFileSync(
      join(root, 'src/packages/eter-orchestrator-policy/src/index.ts'),
      'export const ETER = true\n'
    )
    git(root, ['add', '-A'])
    git(root, ['commit', '--quiet', '-m', 'eter branding + isolated pkg'])

    // Simulated upstream merge accepting theirs on locales, then reapplying brand overlay.
    git(root, ['merge', '--quiet', '--no-commit', '-X', 'theirs', updatedUpstream])
    git(root, ['commit', '--quiet', '-m', 'merge upstream'])

    const reapplied = applyBrandOverlay({ root })
    expect(reapplied.ok).toBe(true)
    expect(
      JSON.parse(readFileSync(join(root, 'src/renderer/src/i18n/locales/pt.json'), 'utf8')).app
        .freshKey
    ).toBe('Éter nuvem pronto')

    const seams = checkUpstreamSeams({ root, baseRef: upstreamBase })
    expect(seams.ok).toBe(true)
    expect(seams.violations).toEqual([])
    expect(seams.coreSeams).toEqual(['package.json'])
    expect(seams.exclusiveFiles).toContain('src/packages/eter-orchestrator-policy/src/index.ts')
    expect(upstreamBase).not.toBe(updatedUpstream)
  })

  it('rejects unallowlisted core modifications in seam guard', () => {
    const root = makeTempDir('eter-seam-violation-')
    initTempRepo(root)
    seedUpstreamBrandFiles(root)
    mkdirSync(join(root, 'src/main/some-core-feature'), { recursive: true })
    writeFileSync(join(root, 'src/main/some-core-feature/index.ts'), 'export const a = 1\n')
    git(root, ['add', '-A'])
    git(root, ['commit', '--quiet', '-m', 'base'])
    const baseRef = git(root, ['rev-parse', 'HEAD'])

    // Allowed exclusive file + allowed seam should pass; arbitrary core file must fail.
    mkdirSync(join(root, 'src/main/eter'), { recursive: true })
    writeFileSync(join(root, 'src/main/eter/boot.ts'), 'export const ok = 1\n')
    writeFileSync(join(root, 'src/main/some-core-feature/index.ts'), 'export const a = 2\n')

    const result = checkUpstreamSeams({ root, baseRef })
    expect(result.ok).toBe(false)
    expect(result.violations).toEqual(['src/main/some-core-feature/index.ts'])
    expect(result.exclusiveFiles).toContain('src/main/eter/boot.ts')
  })
})
