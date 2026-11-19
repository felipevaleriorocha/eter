import { describe, expect, it } from 'vitest'
import { redactSensitiveJson, redactSensitiveText } from './redact-secrets'

describe('redactSensitiveText', () => {
  it('redacts Anthropic, OpenAI/project, Google, GitHub, AWS, Bearer and env secrets', () => {
    const sample = [
      'anthropic=sk-ant-api03-abcdefghijklmnop',
      'openai=sk-proj-1234567890abcdef1234',
      'google=AIzaSyA1234567890abcdefghijk',
      'gh1=ghp_1234567890abcdefghij1234',
      'gh2=github_pat_1234567890_abcdefghijkl',
      'aws=AKIAIOSFODNN7EXAMPLE',
      'auth=Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload',
      'STRIPE_API_KEY="my_super_secret_value"'
    ].join('\n')

    const redacted = redactSensitiveText(sample)

    expect(redacted).toContain('anthropic=[REDACTED:anthropic_key]')
    expect(redacted).toContain('openai=[REDACTED:api_key]')
    expect(redacted).toContain('google=[REDACTED:google_api_key]')
    expect(redacted).toContain('gh1=[REDACTED:github_token]')
    expect(redacted).toContain('gh2=[REDACTED:github_token]')
    expect(redacted).toContain('aws=[REDACTED:aws_access_key]')
    expect(redacted).toContain('auth=Bearer [REDACTED:bearer_token]')
    expect(redacted).toContain('STRIPE_API_KEY="[REDACTED:env_secret]"')

    expect(redacted).not.toContain('sk-ant-api03')
    expect(redacted).not.toContain('sk-proj-')
    expect(redacted).not.toContain('AIzaSyA')
    expect(redacted).not.toContain('ghp_')
    expect(redacted).not.toContain('github_pat_')
    expect(redacted).not.toContain('AKIAIOSFODNN7EXAMPLE')
    expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9')
    expect(redacted).not.toContain('my_super_secret_value')
  })

  it('leaves normal prose, file paths and code identifiers untouched', () => {
    const prose =
      'Completed refactor of src/packages/eter-orchestrator-policy/src/index.ts in 42ms without sk-short tokens.'
    expect(redactSensitiveText(prose)).toBe(prose)
  })
})

describe('redactSensitiveJson', () => {
  it('returns null for null input and recursively redacts string leaves in JSON', () => {
    expect(redactSensitiveJson(null)).toBeNull()

    const rawJson = JSON.stringify({
      nested: {
        token: 'Bearer super-secret-jwt-token-value',
        list: ['sk-ant-api03-secretvalue1234', 'ok']
      },
      count: 3,
      enabled: true
    })

    const redacted = redactSensitiveJson(rawJson)
    expect(redacted).not.toBeNull()
    const parsed = JSON.parse(redacted ?? '{}') as {
      nested: { token: string; list: string[] }
      count: number
      enabled: boolean
    }
    expect(parsed.nested.token).toBe('Bearer [REDACTED:bearer_token]')
    expect(parsed.nested.list).toEqual(['[REDACTED:anthropic_key]', 'ok'])
    expect(parsed.count).toBe(3)
    expect(parsed.enabled).toBe(true)
  })

  it('falls back to text redaction when input is malformed JSON', () => {
    const malformed = '{"secret": "ghp_1234567890abcdefghij1234"'
    expect(redactSensitiveJson(malformed)).toBe('{"secret": "[REDACTED:github_token]"')
  })
})
