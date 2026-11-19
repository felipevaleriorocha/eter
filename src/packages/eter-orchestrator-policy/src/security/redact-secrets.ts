type SecretRule = {
  pattern: RegExp
  replacement: string
}

const SECRET_RULES: readonly SecretRule[] = [
  { pattern: /\bsk-ant-[A-Za-z0-9_-]{12,}\b/g, replacement: '[REDACTED:anthropic_key]' },
  {
    pattern: /\bsk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g,
    replacement: '[REDACTED:api_key]'
  },
  { pattern: /\bAIza[0-9A-Za-z_-]{20,}\b/g, replacement: '[REDACTED:google_api_key]' },
  {
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
    replacement: '[REDACTED:github_token]'
  },
  { pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, replacement: '[REDACTED:github_token]' },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/g, replacement: '[REDACTED:aws_access_key]' },
  {
    pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
    replacement: 'Bearer [REDACTED:bearer_token]'
  },
  {
    pattern:
      /(\b[A-Z0-9_]*(?:API_KEY|ACCESS_KEY|SECRET_KEY|AUTH_TOKEN|ACCESS_TOKEN|REFRESH_TOKEN|CLIENT_SECRET|PRIVATE_KEY|PASSWORD)\s*[:=]\s*['"]?)([^\s'",;}{)\]]{6,})(['"]?)/g,
    replacement: '$1[REDACTED:env_secret]$3'
  }
]

/** Redacts provider keys, bearer tokens and env-style secrets before writing logs or SQLite rows. */
export function redactSensitiveText(text: string): string {
  let redacted = text
  for (const rule of SECRET_RULES) {
    redacted = redacted.replace(rule.pattern, rule.replacement)
  }
  return redacted
}

/** Applies secret redaction recursively to JSON payloads or falls back to string redaction. */
export function redactSensitiveJson(raw: string | null): string | null {
  if (raw === null) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    return JSON.stringify(redactJsonValue(parsed))
  } catch {
    return redactSensitiveText(raw)
  }
}

function redactJsonValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return redactSensitiveText(value)
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactJsonValue(item))
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).map(([key, item]) => [key, redactJsonValue(item)])
    return Object.fromEntries(entries)
  }
  return value
}
