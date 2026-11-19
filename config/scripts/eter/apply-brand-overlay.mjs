/**
 * Deterministic, idempotent Éter branding and i18n overlay over clean Orca upstream catalogs.
 * Upstream sync workflow:
 *   git merge upstream/main && node config/scripts/eter/apply-brand-overlay.mjs
 */
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const DEFAULT_ROOT = resolve(import.meta.dirname, '../../..')
const DEFAULT_OVERLAY = 'config/eter-brand-overlay.json'

function replaceLocaleStrings(value, pattern, replacement) {
  if (typeof value === 'string') {
    return value.replace(pattern, replacement)
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceLocaleStrings(item, pattern, replacement))
  }
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, entry] of Object.entries(value)) {
      out[key] = replaceLocaleStrings(entry, pattern, replacement)
    }
    return out
  }
  return value
}

function applyRuleIdempotently(content, from, to) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n'
  const normalized = eol === '\r\n' ? content.replaceAll('\r\n', '\n') : content
  const normalizedFrom = from.replaceAll('\r\n', '\n')
  const normalizedTo = to.replaceAll('\r\n', '\n')
  if (normalized.includes(normalizedFrom)) {
    const updated = normalized.replaceAll(normalizedFrom, normalizedTo)
    return eol === '\r\n' ? updated.replaceAll('\n', '\r\n') : updated
  }
  if (normalized.includes(normalizedTo)) {
    return content
  }
  return null
}

function applyLocaleOverlays(root, localesConfig, check) {
  const updatedFiles = []
  const missingFiles = []
  const pattern = new RegExp(localesConfig.pattern, localesConfig.flags ?? 'g')

  for (const filename of localesConfig.files) {
    const rel = `${localesConfig.dir}/${filename}`
    const fullPath = join(root, rel)
    if (!existsSync(fullPath)) {
      missingFiles.push(rel)
      continue
    }
    const raw = readFileSync(fullPath, 'utf8')
    const parsed = JSON.parse(raw)
    const transformed = replaceLocaleStrings(parsed, pattern, localesConfig.replacement)
    const next = `${JSON.stringify(transformed, null, 2)}\n`
    const normalizedRaw = raw.replaceAll('\r\n', '\n')
    if (next !== normalizedRaw) {
      updatedFiles.push(rel)
      if (!check) {
        writeFileSync(fullPath, next, 'utf8')
      }
    }
  }
  return { updatedFiles, missingFiles }
}

function applyTextReplacements(root, entries, check) {
  const updatedFiles = []
  const missingFiles = []
  const unmatchedRules = []

  for (const entry of entries) {
    const fullPath = join(root, entry.file)
    if (!existsSync(fullPath)) {
      missingFiles.push(entry.file)
      continue
    }
    const original = readFileSync(fullPath, 'utf8')
    let current = original
    for (const rule of entry.replacements) {
      const next = applyRuleIdempotently(current, rule.from, rule.to)
      if (next === null) {
        unmatchedRules.push({ file: entry.file, from: rule.from })
      } else {
        current = next
      }
    }
    if (current !== original) {
      updatedFiles.push(entry.file)
      if (!check) {
        writeFileSync(fullPath, current, 'utf8')
      }
    }
  }
  return { updatedFiles, missingFiles, unmatchedRules }
}

function applyPackageJsonFields(root, fields, check) {
  const rel = 'package.json'
  const fullPath = join(root, rel)
  if (!existsSync(fullPath) || !fields || Object.keys(fields).length === 0) {
    return []
  }
  const raw = readFileSync(fullPath, 'utf8')
  const pkg = JSON.parse(raw)
  let changed = false
  for (const [key, value] of Object.entries(fields)) {
    if (pkg[key] !== value) {
      pkg[key] = value
      changed = true
    }
  }
  if (!changed) {
    return []
  }
  if (!check) {
    writeFileSync(fullPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')
  }
  return [rel]
}

export function applyBrandOverlay({
  root = DEFAULT_ROOT,
  overlayPath = DEFAULT_OVERLAY,
  check = false
} = {}) {
  const resolvedRoot = resolve(root)
  const resolvedOverlay = resolve(resolvedRoot, overlayPath)
  const overlay = JSON.parse(readFileSync(resolvedOverlay, 'utf8'))

  const localeResult = overlay.locales
    ? applyLocaleOverlays(resolvedRoot, overlay.locales, check)
    : { updatedFiles: [], missingFiles: [] }
  const textResult = overlay.textReplacements
    ? applyTextReplacements(resolvedRoot, overlay.textReplacements, check)
    : { updatedFiles: [], missingFiles: [], unmatchedRules: [] }
  const pkgUpdated = applyPackageJsonFields(resolvedRoot, overlay.packageJsonFields, check)

  const updatedFiles = [...localeResult.updatedFiles, ...textResult.updatedFiles, ...pkgUpdated]
  const missingFiles = [...localeResult.missingFiles, ...textResult.missingFiles]
  const unmatchedRules = textResult.unmatchedRules

  return {
    ok:
      updatedFiles.length === 0
        ? missingFiles.length === 0 && unmatchedRules.length === 0
        : !check && missingFiles.length === 0 && unmatchedRules.length === 0,
    check,
    updatedFiles,
    missingFiles,
    unmatchedRules
  }
}

function parseCliArgs(argv) {
  let check = false
  let root = DEFAULT_ROOT
  let overlayPath = DEFAULT_OVERLAY
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--check') {
      check = true
    } else if (arg === '--root' && argv[i + 1]) {
      root = argv[i + 1]
      i += 1
    } else if (arg === '--overlay' && argv[i + 1]) {
      overlayPath = argv[i + 1]
      i += 1
    }
  }
  return { check, root, overlayPath }
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  const args = parseCliArgs(process.argv.slice(2))
  const result = applyBrandOverlay(args)
  if (result.missingFiles.length > 0) {
    console.error(`Missing overlay files: ${result.missingFiles.join(', ')}`)
  }
  if (result.unmatchedRules.length > 0) {
    for (const err of result.unmatchedRules) {
      console.error(`Unmatched overlay rule in ${err.file}: ${err.from.slice(0, 60)}`)
    }
  }
  if (args.check && result.updatedFiles.length > 0) {
    console.error(`Brand overlay drift detected (${result.updatedFiles.length} file(s)):`)
    for (const file of result.updatedFiles) {
      console.error(`  - ${file}`)
    }
    process.exitCode = 1
  } else if (!result.ok) {
    process.exitCode = 1
  } else {
    const verb = args.check ? 'clean' : `applied (${result.updatedFiles.length} updated)`
    console.log(`Éter brand overlay ${verb}.`)
  }
}
