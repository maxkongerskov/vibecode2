// Authored syntax colouring and unified-diff parsing for transcript code blocks.
// Deliberately small: a regex tokenizer that covers the languages this desk actually
// shows (TS/JS/JSON/Swift/sh/logs). Tokens map to --vc-syn-* in transcript.css.

export type TokenKind = 'plain' | 'keyword' | 'string' | 'number' | 'comment' | 'fn'

export interface Token {
  text: string
  kind: TokenKind
}

const KEYWORDS = new Set([
  // TS / JS
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'switch', 'case', 'break',
  'continue', 'import', 'export', 'from', 'default', 'async', 'await', 'new', 'class', 'extends',
  'interface', 'type', 'enum', 'implements', 'public', 'private', 'protected', 'readonly', 'typeof',
  'instanceof', 'throw', 'try', 'catch', 'finally', 'true', 'false', 'null', 'undefined', 'void', 'in', 'of',
  'as', 'is', 'this', 'super', 'static', 'declare', 'namespace', 'keyof', 'satisfies',
  // Swift
  'struct', 'func', 'guard', 'defer', 'throws', 'mutating', 'some', 'any', 'nil', 'self', 'final', 'where',
  // Python
  'def', 'elif', 'pass', 'with', 'lambda', 'None', 'True', 'False', 'and', 'or', 'not',
  // Shell
  'echo', 'then', 'fi', 'done', 'do', 'esac', 'local', 'export', 'cd', 'cat', 'ls', 'mkdir', 'rm', 'cp', 'mv'
])

const HASH_COMMENT_LANGS = new Set(['sh', 'bash', 'zsh', 'shell', 'py', 'python', 'yaml', 'yml', 'toml', 'rb', 'ruby'])

/** Split source into coloured tokens. Unknown languages still get strings, numbers and comments. */
export function highlight(code: string, lang = ''): Token[] {
  const language = lang.toLowerCase()
  if (language === 'json') {
    // JSON has no comments or keywords — strings (keys included) and numbers only.
    return scan(code, false, new Set())
  }
  const hashComments = HASH_COMMENT_LANGS.has(language)
  const keywords = language === '' || language === 'text' || language === 'txt' || language === 'log' ? new Set<string>() : KEYWORDS
  return scan(code, hashComments, keywords)
}

function scan(code: string, hashComments: boolean, keywords: Set<string>): Token[] {
  const commentAlt = hashComments ? String.raw`#[^\n]*` : String.raw`\/\/[^\n]*|\/\*[\s\S]*?\*\/`
  const pattern = new RegExp(
    `(?<comment>${commentAlt})` +
      String.raw`|(?<string>"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\x60(?:[^\x60\\]|\\.)*\x60)` +
      String.raw`|(?<number>\b\d[\d_]*(?:\.\d+)?\b)` +
      String.raw`|(?<ident>[A-Za-z_$][\w$]*)`,
    'g'
  )
  const tokens: Token[] = []
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(code)) !== null) {
    const groups = match.groups ?? {}
    const text = match[0]
    if (match.index > cursor) tokens.push({ text: code.slice(cursor, match.index), kind: 'plain' })
    let kind: TokenKind = 'plain'
    if (groups.comment !== undefined) kind = 'comment'
    else if (groups.string !== undefined) kind = 'string'
    else if (groups.number !== undefined) kind = 'number'
    else if (groups.ident !== undefined) {
      if (keywords.has(text)) kind = 'keyword'
      else if (/^\s*\(/.test(code.slice(match.index + text.length))) kind = 'fn'
    }
    tokens.push({ text, kind })
    cursor = match.index + text.length
  }
  if (cursor < code.length) tokens.push({ text: code.slice(cursor), kind: 'plain' })
  return tokens
}

/* ── Unified diff ───────────────────────────────────────────────────────────── */

export type DiffLineKind = 'add' | 'del' | 'ctx' | 'hunk' | 'meta' | 'file'

export interface DiffLine {
  kind: DiffLineKind
  text: string
}

/** Classify the lines of a unified diff for DiffBlock. Always returns at least one line. */
export function parseUnifiedDiff(text: string): DiffLine[] {
  if (text.trim() === '') return []
  return text.replace(/\n$/, '').split('\n').map((line): DiffLine => {
    if (line.startsWith('diff --git') || line.startsWith('index ') || line.startsWith('\\')) return { kind: 'meta', text: line }
    if (line.startsWith('+++') || line.startsWith('---')) return { kind: 'file', text: line }
    if (line.startsWith('@@')) return { kind: 'hunk', text: line }
    if (line.startsWith('+')) return { kind: 'add', text: line.slice(1) }
    if (line.startsWith('-')) return { kind: 'del', text: line.slice(1) }
    if (line.startsWith(' ')) return { kind: 'ctx', text: line.slice(1) }
    return { kind: 'meta', text: line }
  })
}

export function diffStats(text: string): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  for (const line of parseUnifiedDiff(text)) {
    if (line.kind === 'add') additions += 1
    if (line.kind === 'del') deletions += 1
  }
  return { additions, deletions }
}
