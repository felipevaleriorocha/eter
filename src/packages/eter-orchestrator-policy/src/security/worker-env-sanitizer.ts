export type ProviderEnvRule = {
  readonly provider: string
  readonly aliases: readonly string[]
  readonly exactKeys: readonly string[]
  readonly prefixes: readonly string[]
}

export type WorkerEnvSanitizerOptions = {
  provider: string
  allowList?: readonly string[]
  extraDenyList?: readonly string[]
}

export type SanitizedWorkerEnv = {
  env: Record<string, string>
  removed: string[]
}

const GOOGLE_SHARED_PREFIXES = ['GEMINI_', 'GOOGLE_', 'VERTEX_', 'GCLOUD_'] as const

/** Data-driven ownership table for provider credentials; extend by adding an entry here. */
export const PROVIDER_ENV_RULES: readonly ProviderEnvRule[] = [
  {
    provider: 'claude',
    aliases: ['claude-code', 'claude-agent-teams', 'anthropic'],
    exactKeys: [],
    prefixes: ['ANTHROPIC_', 'CLAUDE_']
  },
  { provider: 'codex', aliases: ['openai'], exactKeys: [], prefixes: ['OPENAI_', 'CODEX_'] },
  {
    provider: 'gemini',
    aliases: ['gemini-cli', 'google'],
    exactKeys: [],
    prefixes: GOOGLE_SHARED_PREFIXES
  },
  {
    provider: 'antigravity',
    aliases: ['agy'],
    exactKeys: [],
    prefixes: ['AGY_', 'ANTIGRAVITY_', ...GOOGLE_SHARED_PREFIXES]
  },
  { provider: 'bedrock', aliases: ['aws-bedrock'], exactKeys: [], prefixes: ['AWS_', 'BEDROCK_'] },
  {
    provider: 'claude-bedrock',
    aliases: [],
    exactKeys: [],
    prefixes: ['ANTHROPIC_', 'CLAUDE_', 'AWS_', 'BEDROCK_']
  },
  {
    provider: 'azure-openai',
    aliases: ['azure'],
    exactKeys: [],
    prefixes: ['AZURE_OPENAI_', 'AZURE_AI_']
  },
  { provider: 'openrouter', aliases: [], exactKeys: [], prefixes: ['OPENROUTER_'] },
  { provider: 'groq', aliases: [], exactKeys: [], prefixes: ['GROQ_'] },
  { provider: 'mistral', aliases: ['mistral-vibe'], exactKeys: [], prefixes: ['MISTRAL_'] },
  { provider: 'deepseek', aliases: ['dsh'], exactKeys: [], prefixes: ['DEEPSEEK_'] },
  { provider: 'grok', aliases: ['xai'], exactKeys: [], prefixes: ['XAI_', 'GROK_'] },
  { provider: 'kimi', aliases: ['moonshot'], exactKeys: [], prefixes: ['KIMI_', 'MOONSHOT_'] },
  { provider: 'copilot', aliases: [], exactKeys: [], prefixes: ['COPILOT_'] },
  { provider: 'cursor', aliases: ['cursor-agent'], exactKeys: [], prefixes: ['CURSOR_'] },
  {
    provider: 'qwen',
    aliases: ['qwen-code', 'dashscope'],
    exactKeys: [],
    prefixes: ['DASHSCOPE_', 'QWEN_']
  },
  { provider: 'perplexity', aliases: [], exactKeys: [], prefixes: ['PERPLEXITY_'] },
  { provider: 'cohere', aliases: [], exactKeys: [], prefixes: ['COHERE_'] },
  { provider: 'together', aliases: [], exactKeys: [], prefixes: ['TOGETHER_'] },
  { provider: 'fireworks', aliases: [], exactKeys: [], prefixes: ['FIREWORKS_'] },
  {
    provider: 'huggingface',
    aliases: ['hf'],
    exactKeys: ['HF_TOKEN'],
    prefixes: ['HUGGINGFACE_', 'HF_API_']
  },
  { provider: 'cerebras', aliases: [], exactKeys: [], prefixes: ['CEREBRAS_'] },
  { provider: 'replicate', aliases: [], exactKeys: [], prefixes: ['REPLICATE_'] },
  { provider: 'zcode', aliases: ['zhipu', 'zai'], exactKeys: [], prefixes: ['ZHIPU_', 'ZAI_'] }
]

type NormalizedKeyMatcher = {
  readonly exactKeys: ReadonlySet<string>
  readonly prefixes: readonly string[]
}

const PROVIDER_RULE_LOOKUP = buildProviderRuleLookup(PROVIDER_ENV_RULES)
const ALL_CREDENTIAL_EXACT_KEYS: ReadonlySet<string> = new Set(
  PROVIDER_ENV_RULES.flatMap((rule) => rule.exactKeys.map((key) => key.toUpperCase()))
)
const ALL_CREDENTIAL_PREFIXES: readonly string[] = [
  ...new Set(
    PROVIDER_ENV_RULES.flatMap((rule) => rule.prefixes.map((prefix) => prefix.toUpperCase()))
  )
]

function buildProviderRuleLookup(
  rules: readonly ProviderEnvRule[]
): ReadonlyMap<string, NormalizedKeyMatcher> {
  const map = new Map<string, NormalizedKeyMatcher>()
  for (const rule of rules) {
    const normalized: NormalizedKeyMatcher = {
      exactKeys: new Set(rule.exactKeys.map((key) => key.toUpperCase())),
      prefixes: rule.prefixes.map((prefix) => prefix.toUpperCase())
    }
    map.set(rule.provider.trim().toLowerCase(), normalized)
    for (const alias of rule.aliases) {
      map.set(alias.trim().toLowerCase(), normalized)
    }
  }
  return map
}

function compilePatternList(entries: readonly string[] | undefined): NormalizedKeyMatcher {
  const exactKeys = new Set<string>()
  const prefixes: string[] = []
  if (!entries) {
    return { exactKeys, prefixes }
  }
  for (const raw of entries) {
    const trimmed = raw.trim().toUpperCase()
    if (!trimmed) {
      continue
    }
    if (trimmed.endsWith('*')) {
      const prefix = trimmed.slice(0, -1)
      if (prefix) {
        prefixes.push(prefix)
      }
    } else {
      exactKeys.add(trimmed)
    }
  }
  return { exactKeys, prefixes }
}

function matchesRule(upperKey: string, rule: NormalizedKeyMatcher): boolean {
  return rule.exactKeys.has(upperKey) || rule.prefixes.some((prefix) => upperKey.startsWith(prefix))
}

function isAnyProviderCredentialKey(upperKey: string): boolean {
  return (
    ALL_CREDENTIAL_EXACT_KEYS.has(upperKey) ||
    ALL_CREDENTIAL_PREFIXES.some((prefix) => upperKey.startsWith(prefix))
  )
}

/** Strips other providers' credentials from a worker env without mutating input or values. */
export function sanitizeWorkerEnv(
  env: Readonly<Record<string, string | undefined>>,
  options: WorkerEnvSanitizerOptions
): SanitizedWorkerEnv {
  const normalizedProvider = options.provider.trim().toLowerCase()
  const ownedRule = PROVIDER_RULE_LOOKUP.get(normalizedProvider)
  const allowPatterns = compilePatternList(options.allowList)
  const denyPatterns = compilePatternList(options.extraDenyList)

  const sanitized: Record<string, string> = {}
  const removed: string[] = []

  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) {
      continue
    }
    // Compare uppercased so Windows mixed-case env var names never bypass credential filtering.
    const upperKey = key.toUpperCase()

    if (matchesRule(upperKey, denyPatterns)) {
      removed.push(key)
      continue
    }
    if (matchesRule(upperKey, allowPatterns)) {
      sanitized[key] = value
      continue
    }
    if (ownedRule && matchesRule(upperKey, ownedRule)) {
      sanitized[key] = value
      continue
    }
    if (isAnyProviderCredentialKey(upperKey)) {
      removed.push(key)
      continue
    }
    sanitized[key] = value
  }

  return { env: sanitized, removed }
}
