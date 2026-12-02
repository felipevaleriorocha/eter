import { describe, expect, it } from 'vitest'
import { PROVIDER_ENV_RULES, sanitizeWorkerEnv } from './worker-env-sanitizer'

describe('sanitizeWorkerEnv', () => {
  it('strips ANTHROPIC_API_KEY from codex workers and OPENAI_API_KEY from claude workers', () => {
    const baseEnv = {
      PATH: '/usr/local/bin:/usr/bin',
      HOME: '/home/dev',
      ANTHROPIC_API_KEY: 'sk-ant-api03-secret-claude-key',
      CLAUDE_CONFIG_DIR: '/home/dev/.claude',
      OPENAI_API_KEY: 'sk-proj-secret-openai-key',
      CODEX_HOME: '/home/dev/.codex',
      GEMINI_API_KEY: 'AIzaSySecretGeminiKey1234567890',
      GOOGLE_API_KEY: 'AIzaSySecretGoogleKey1234567890',
      AZURE_OPENAI_API_KEY: 'azure-secret-key',
      AZURE_OPENAI_ENDPOINT: 'https://example.openai.azure.com',
      OPENROUTER_API_KEY: 'sk-or-secret',
      GROQ_API_KEY: 'gsk-secret',
      MISTRAL_API_KEY: 'mistral-secret',
      DEEPSEEK_API_KEY: 'deepseek-secret',
      XAI_API_KEY: 'xai-secret',
      AWS_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE',
      AWS_SECRET_ACCESS_KEY: 'aws-secret-access-key',
      AWS_BEARER_TOKEN_BEDROCK: 'bedrock-token'
    }

    const codexResult = sanitizeWorkerEnv(baseEnv, { provider: 'codex' })
    expect(codexResult.env.OPENAI_API_KEY).toBe('sk-proj-secret-openai-key')
    expect(codexResult.env.CODEX_HOME).toBe('/home/dev/.codex')
    expect(codexResult.env.PATH).toBe('/usr/local/bin:/usr/bin')
    expect(codexResult.env.HOME).toBe('/home/dev')
    expect(codexResult.env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(codexResult.env.CLAUDE_CONFIG_DIR).toBeUndefined()
    expect(codexResult.env.GEMINI_API_KEY).toBeUndefined()
    expect(codexResult.env.GOOGLE_API_KEY).toBeUndefined()
    expect(codexResult.env.AZURE_OPENAI_API_KEY).toBeUndefined()
    expect(codexResult.env.OPENROUTER_API_KEY).toBeUndefined()
    expect(codexResult.env.GROQ_API_KEY).toBeUndefined()
    expect(codexResult.env.MISTRAL_API_KEY).toBeUndefined()
    expect(codexResult.env.DEEPSEEK_API_KEY).toBeUndefined()
    expect(codexResult.env.XAI_API_KEY).toBeUndefined()
    expect(codexResult.env.AWS_ACCESS_KEY_ID).toBeUndefined()
    expect(codexResult.env.AWS_SECRET_ACCESS_KEY).toBeUndefined()
    expect(codexResult.env.AWS_BEARER_TOKEN_BEDROCK).toBeUndefined()
    expect(codexResult.removed).toEqual([
      'ANTHROPIC_API_KEY',
      'CLAUDE_CONFIG_DIR',
      'GEMINI_API_KEY',
      'GOOGLE_API_KEY',
      'AZURE_OPENAI_API_KEY',
      'AZURE_OPENAI_ENDPOINT',
      'OPENROUTER_API_KEY',
      'GROQ_API_KEY',
      'MISTRAL_API_KEY',
      'DEEPSEEK_API_KEY',
      'XAI_API_KEY',
      'AWS_ACCESS_KEY_ID',
      'AWS_SECRET_ACCESS_KEY',
      'AWS_BEARER_TOKEN_BEDROCK'
    ])

    const claudeResult = sanitizeWorkerEnv(baseEnv, { provider: 'claude' })
    expect(claudeResult.env.ANTHROPIC_API_KEY).toBe('sk-ant-api03-secret-claude-key')
    expect(claudeResult.env.CLAUDE_CONFIG_DIR).toBe('/home/dev/.claude')
    expect(claudeResult.env.OPENAI_API_KEY).toBeUndefined()
    expect(claudeResult.env.CODEX_HOME).toBeUndefined()
    expect(claudeResult.env.AWS_ACCESS_KEY_ID).toBeUndefined()
    expect(claudeResult.removed).toContain('OPENAI_API_KEY')
    expect(claudeResult.removed).toContain('AWS_SECRET_ACCESS_KEY')
    expect(claudeResult.removed).not.toContain('ANTHROPIC_API_KEY')
  })

  it('keeps GEMINI_*/GOOGLE_* for gemini and agy and AWS_* for bedrock', () => {
    const sharedEnv = {
      ANTHROPIC_API_KEY: 'ant-secret',
      OPENAI_API_KEY: 'oai-secret',
      GEMINI_API_KEY: 'gem-secret',
      GOOGLE_API_KEY: 'goog-secret',
      AGY_AUTH_TOKEN: 'agy-secret',
      AWS_ACCESS_KEY_ID: 'aws-key',
      AWS_SESSION_TOKEN: 'aws-session'
    }

    const geminiResult = sanitizeWorkerEnv(sharedEnv, { provider: 'gemini' })
    expect(geminiResult.env).toEqual({
      GEMINI_API_KEY: 'gem-secret',
      GOOGLE_API_KEY: 'goog-secret'
    })

    const agyResult = sanitizeWorkerEnv(sharedEnv, { provider: 'agy' })
    expect(agyResult.env).toEqual({
      GEMINI_API_KEY: 'gem-secret',
      GOOGLE_API_KEY: 'goog-secret',
      AGY_AUTH_TOKEN: 'agy-secret'
    })

    const bedrockResult = sanitizeWorkerEnv(sharedEnv, { provider: 'bedrock' })
    expect(bedrockResult.env).toEqual({
      AWS_ACCESS_KEY_ID: 'aws-key',
      AWS_SESSION_TOKEN: 'aws-session'
    })
  })

  it('matches env var names case-insensitively on Windows and preserves OS essentials', () => {
    const winEnv = {
      Path: 'C:\\Windows\\System32;C:\\Program Files\\nodejs',
      SystemRoot: 'C:\\Windows',
      UserProfile: 'C:\\Users\\Dev',
      Temp: 'C:\\Users\\Dev\\AppData\\Local\\Temp',
      COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
      Anthropic_Api_Key: 'sk-ant-mixed-case-secret',
      openai_api_key: 'sk-openai-lowercase-secret',
      Aws_Secret_Access_Key: 'aws-mixed-case-secret',
      OpenRouter_Api_Key: 'openrouter-mixed-case-secret'
    }

    const result = sanitizeWorkerEnv(winEnv, { provider: 'CLAUDE' })

    expect(result.env).toEqual({
      Path: 'C:\\Windows\\System32;C:\\Program Files\\nodejs',
      SystemRoot: 'C:\\Windows',
      UserProfile: 'C:\\Users\\Dev',
      Temp: 'C:\\Users\\Dev\\AppData\\Local\\Temp',
      COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
      Anthropic_Api_Key: 'sk-ant-mixed-case-secret'
    })
    expect(result.removed).toEqual([
      'openai_api_key',
      'Aws_Secret_Access_Key',
      'OpenRouter_Api_Key'
    ])
    // Ensure removed reports variable names only and never secret values.
    expect(result.removed.join(',')).not.toContain('secret')
  })

  it('supports allowList and extraDenyList with deny precedence and prefix wildcards', () => {
    const env = {
      PATH: '/usr/bin',
      ANTHROPIC_API_KEY: 'ant-secret',
      CLAUDE_CODE_OAUTH_TOKEN: 'oauth-secret',
      AWS_REGION: 'us-east-1',
      AWS_SECRET_ACCESS_KEY: 'aws-secret',
      GITHUB_TOKEN: 'ghp_1234567890abcdefghij1234',
      CUSTOM_CORP_SECRET: 'corp-secret'
    }

    const result = sanitizeWorkerEnv(env, {
      provider: 'claude',
      allowList: ['aws_region', 'github_token'],
      extraDenyList: ['GITHUB_TOKEN', 'claude_code_*', 'custom_corp_secret']
    })

    expect(result.env).toEqual({
      PATH: '/usr/bin',
      ANTHROPIC_API_KEY: 'ant-secret',
      AWS_REGION: 'us-east-1'
    })
    expect(result.removed).toEqual([
      'CLAUDE_CODE_OAUTH_TOKEN',
      'AWS_SECRET_ACCESS_KEY',
      'GITHUB_TOKEN',
      'CUSTOM_CORP_SECRET'
    ])
  })

  it('strips all known provider credentials for unknown providers and never mutates input', () => {
    const original: Record<string, string | undefined> = {
      PATH: '/usr/bin',
      HOME: '/home/dev',
      ANTHROPIC_API_KEY: 'ant-key',
      OPENAI_API_KEY: 'oai-key',
      GEMINI_API_KEY: 'gem-key',
      UNDEFINED_VAR: undefined
    }
    const snapshot = { ...original }

    const result = sanitizeWorkerEnv(original, { provider: 'unknown-custom-cli' })

    expect(original).toEqual(snapshot)
    expect(result.env).toEqual({ PATH: '/usr/bin', HOME: '/home/dev' })
    expect(result.removed).toEqual(['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY'])
    expect(PROVIDER_ENV_RULES.some((rule) => rule.provider === 'claude')).toBe(true)
    expect(PROVIDER_ENV_RULES.some((rule) => rule.provider === 'codex')).toBe(true)
  })
})
