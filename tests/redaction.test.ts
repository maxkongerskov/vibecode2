// Safety depth: high-confidence credential redaction for persisted/exported text.
// The redactor is deliberately narrow (obvious token shapes only) so normal source and
// prose in exports and audit logs are not mangled.
import { describe, expect, it } from 'vitest'
import { containsSecret, redactSecrets } from '@modules/protocol'
import { blockedFromApproval, blockedFromToolResult, makeBlockedEntry } from '@modules/permissions'
import { renderConversationMarkdown, sanitizeBlockedEntry, type SessionRecord } from '@modules/projects'

const BEARER = 'Bearer qwertyuiopasdfghjklzxcvbnm123456'
const SK_KEY = 'sk-proj-abcdefghijklmnopqrstuvwx1234'
const GITHUB_TOKEN = 'ghp_1234567890abcdefghijklmnopqrstuvwx'
const SLACK_TOKEN = ['xoxb', '123456789012', 'abcdefghijklmnop'].join('-')
const SLACK_WEBHOOK = 'https://hooks.slack.com/services/T00000000/B00000000/abcdefghijklmnop'
const AWS_KEY = 'AKIAIOSFODNN7EXAMPLE'
const GOOGLE_KEY = 'AIzaSyA1234567890abcdefghijklmnopqrstuv'

describe('credential redactor', () => {
  it('redacts obvious Bearer, API-key, GitHub, Slack, AWS and Google token shapes', () => {
    const text = [
      `Authorization: ${BEARER}`,
      `OPENAI_API_KEY=${SK_KEY}`,
      `token ${GITHUB_TOKEN}`,
      `slack ${SLACK_TOKEN}`,
      `webhook ${SLACK_WEBHOOK}`,
      `aws ${AWS_KEY}`,
      `google ${GOOGLE_KEY}`
    ].join('\n')
    const redacted = redactSecrets(text)
    expect(redacted).not.toContain('qwertyuiopasdfghjklzxcvbnm123456')
    expect(redacted).not.toContain(SK_KEY)
    expect(redacted).not.toContain(GITHUB_TOKEN)
    expect(redacted).not.toContain(SLACK_TOKEN)
    expect(redacted).not.toContain('abcdefghijklmnop')
    expect(redacted).not.toContain(AWS_KEY)
    expect(redacted).not.toContain(GOOGLE_KEY)
    expect(redacted).toContain('Bearer [REDACTED:bearer]')
    expect(redacted).toContain('[REDACTED:api-key]')
    expect(redacted).toContain('[REDACTED:github-token]')
    expect(redacted).toContain('[REDACTED:slack-token]')
    expect(redacted).toContain('[REDACTED:slack-webhook]')
    expect(redacted).toContain('[REDACTED:aws-access-key]')
    expect(redacted).toContain('[REDACTED:google-api-key]')
    expect(containsSecret(text)).toBe(true)
    // Stable and idempotent: markers never match again.
    expect(redactSecrets(redacted)).toBe(redacted)
  })

  it('leaves ordinary source code, prose and short lookalike strings untouched', () => {
    const source = [
      'const header = { Authorization: `Bearer ${token}` }',
      "if (text.startsWith('Bearer ')) return text",
      'const keyName = "sk-short"',
      'const prefix = "ghp_ is a GitHub token prefix"',
      'const awsDocs = "AKIA is the long-term access-key prefix"',
      '// Mention xoxb- in docs without a real token',
      'export function redactSecrets(text: string): string { return text }'
    ].join('\n')
    expect(redactSecrets(source)).toBe(source)
    expect(containsSecret(source)).toBe(false)
    expect(redactSecrets('')).toBe('')
  })
})

describe('redaction at persistence/export boundaries', () => {
  it('redacts exported Markdown without changing ordinary conversation text', () => {
    const record: SessionRecord = {
      id: 's-1',
      title: 'Debug the failing request',
      projectId: 'p-1',
      projectRoot: '/Users/max/Projects/alpha',
      workdir: '/Users/max/Projects/alpha',
      worktree: null,
      backend: { kind: 'ollama', baseURL: 'http://127.0.0.1:11434/v1' },
      modelId: 'qwen3-8b',
      modes: { think: 'high', verbose: 'standard', focus: false, permission: 'build' },
      createdAt: 1000,
      updatedAt: 2000,
      preview: 'Debug the failing request',
      turns: 1
    }
    const markdown = renderConversationMarkdown(
      record,
      [
        { id: 'u1', kind: 'user', turnId: 't1', content: `Use this key: ${SK_KEY}` },
        { id: 'a1', kind: 'assistant', turnId: 't1', content: 'The token was rejected; rotate it.' },
        {
          id: 'tl1',
          kind: 'tool',
          turnId: 't1',
          name: 'run_shell',
          state: 'ok',
          resultContent: `GET failed with ${AWS_KEY} and ${GITHUB_TOKEN}`,
          durationMs: 30
        },
        {
          id: 'ap1',
          kind: 'approval',
          turnId: 't1',
          toolName: 'run_shell',
          decision: 'deny',
          command: `curl -H 'Authorization: ${BEARER}' https://example.test`
        }
      ],
      { exportedAt: Date.UTC(2026, 11, 28, 9, 30), projectName: 'alpha' }
    )
    expect(markdown).toContain('Debug the failing request')
    expect(markdown).toContain('The token was rejected; rotate it.')
    expect(markdown).not.toContain(SK_KEY)
    expect(markdown).not.toContain(AWS_KEY)
    expect(markdown).not.toContain(GITHUB_TOKEN)
    expect(markdown).not.toContain('qwertyuiopasdfghjklzxcvbnm123456')
    expect(markdown).toContain('[REDACTED:api-key]')
    expect(markdown).toContain('[REDACTED:aws-access-key]')
    expect(markdown).toContain('[REDACTED:github-token]')
    expect(markdown).toContain('Bearer [REDACTED:bearer]')
  })

  it('redacts blocked-log drafts and persisted entries', () => {
    const draft = blockedFromToolResult(
      'run_shell',
      JSON.stringify({ command: `curl -H "Authorization: ${BEARER}" https://example.test` }),
      `Denied by rule for key ${SK_KEY}`
    )
    expect(draft).not.toBeNull()
    expect(draft?.subject).not.toContain('qwertyuiopasdfghjklzxcvbnm123456')
    expect(draft?.subject).toContain('Bearer [REDACTED:bearer]')
    expect(draft?.reason).not.toContain(SK_KEY)
    expect(draft?.reason).toContain('[REDACTED:api-key]')

    const denied = blockedFromApproval(
      { toolName: 'run_shell', command: `export GITHUB_TOKEN=${GITHUB_TOKEN}`, reason: `secret ${SK_KEY}` },
      'deny'
    )
    expect(denied.subject).toBe('export GITHUB_TOKEN=[REDACTED:github-token]')
    expect(denied.reason).not.toContain(SK_KEY)

    const entry = makeBlockedEntry(draft!, { projectRoot: '/Users/max/Projects/alpha', now: 1_700_000_000_000, id: 'b-1' })
    const sanitized = sanitizeBlockedEntry({
      ...entry,
      subject: `Authorization: ${BEARER}`,
      reason: `leaked ${AWS_KEY}`
    })
    expect(sanitized?.subject).not.toContain('qwertyuiopasdfghjklzxcvbnm123456')
    expect(sanitized?.reason).not.toContain(AWS_KEY)
    expect(sanitized?.reason).toContain('[REDACTED:aws-access-key]')
  })
})
