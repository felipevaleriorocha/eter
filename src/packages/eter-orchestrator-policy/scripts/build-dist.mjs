import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { runProcess } from '@orca/process-host'

const STAGING_PREFIX = '.dist-staging-'
const COMPILE_TIMEOUT_MS = 120_000

function resolveTscPath(packageDir) {
  const manifestPath = createRequire(join(packageDir, 'package.json')).resolve(
    'typescript/package.json'
  )
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const bin = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin?.tsc
  if (!bin) {
    throw new Error(`${manifestPath} does not declare a tsc binary`)
  }
  return join(dirname(manifestPath), bin)
}

export async function buildPackageDist(packageDir) {
  const stagingDir = join(packageDir, `${STAGING_PREFIX}${randomUUID().slice(0, 8)}`)
  const distDir = join(packageDir, 'dist')
  try {
    const compile = await runProcess({
      program: process.execPath,
      args: [resolveTscPath(packageDir), '-p', 'tsconfig.json', '--outDir', stagingDir],
      cwd: packageDir,
      timeoutMs: COMPILE_TIMEOUT_MS
    })
    if (compile.code !== 0) {
      const detail = [compile.stdout, compile.stderr].filter(Boolean).join('\n').trim()
      throw new Error(
        `@eter/orchestrator-policy compilation failed (${compile.code})${detail ? `:\n${detail}` : ''}`
      )
    }
    if (existsSync(distDir)) {
      rmSync(distDir, { recursive: true, force: true })
    }
    mkdirSync(distDir, { recursive: true })
    cpSync(stagingDir, distDir, { recursive: true })
  } finally {
    rmSync(stagingDir, { recursive: true, force: true })
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  const packageDir = resolve(process.argv[2] ?? dirname(import.meta.dirname))
  await buildPackageDist(packageDir)
}
