// High-confidence credential redaction for persisted/exported text (audit logs and
// conversation exports). Deliberately narrow: only well-known token shapes are replaced,
// so ordinary source code and prose pass through untouched. This is a last line of defense
// for artifacts that leave live context — it is not applied to normal tool output, because
// mangling source, docs, or test fixtures in the model's context does more harm than good.

interface RedactionRule {
  pattern: RegExp
  replacement: string
}

const RULES: RedactionRule[] = [
  // Authorization header / Bearer token. Require a token-like run of at least 16 chars so
  // prose such as "Bearer authentication" is not touched. Keep the scheme for readability.
  {
    pattern: /(\bBearer\s+)[A-Za-z0-9._~+/-]{16,}=*/gi,
    replacement: '$1[REDACTED:bearer]'
  },
  // OpenAI / Anthropic style `sk-` keys (including sk-proj- / sk-ant- / sk-live-).
  {
    pattern: /\bsk-(?:(?:proj|ant|live)-)?[A-Za-z0-9_-]{16,}\b/g,
    replacement: '[REDACTED:api-key]'
  },
  // GitHub classic and fine-grained personal access tokens.
  {
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    replacement: '[REDACTED:github-token]'
  },
  // Slack bot/user/app/refresh/session tokens and incoming webhook URLs.
  {
    pattern: /\bxox[abeprs]-[A-Za-z0-9-]{10,}\b/g,
    replacement: '[REDACTED:slack-token]'
  },
  {
    pattern: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/g,
    replacement: '[REDACTED:slack-webhook]'
  },
  // AWS access key IDs (long-term and temporary).
  {
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: '[REDACTED:aws-access-key]'
  },
  // Google API keys.
  {
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    replacement: '[REDACTED:google-api-key]'
  }
]

/** Replace obvious credential tokens with stable `[REDACTED:<kind>]` markers. */
export function redactSecrets(text: string): string {
  if (!text) return text
  let output = text
  for (const rule of RULES) {
    output = output.replace(rule.pattern, rule.replacement)
  }
  return output
}

/** True when the text contains a credential shape this redactor recognises. */
export function containsSecret(text: string): boolean {
  return redactSecrets(text) !== text
}
