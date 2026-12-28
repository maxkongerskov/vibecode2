// TypeScript port of the parts of AgentCore's SafeBash + CommandPrefixNormalizer that
// the approval row needs: the "Always allow <prefix>" suggestion and the dangerous-
// command guard that suppresses it (dangerous shell is never rule-suggested, mirroring
// PermissionRules.suggestions(forShellCommand:)). Kept small and pure; the engine
// remains the authority — the rule it receives is evaluated by AgentCore itself.

const WRAPPERS = new Set([
  'env',
  'nice',
  'nohup',
  'time',
  'command',
  'builtin',
  'stdbuf',
  'timeout',
  'ionice',
  'chrt',
  'xargs'
])

const DANGEROUS_PREFIXES = [
  'rm',
  'chmod',
  'chown',
  'chgrp',
  'chattr',
  'pkill',
  'kill',
  'killall',
  'git push',
  'eval',
  'source',
  '.'
]

const DANGEROUS_PATTERNS = [
  'mkfs',
  'dd if=',
  'dd of=',
  'git reset --hard',
  'git clean -fd',
  'git clean -f',
  '> /dev/',
  'curl | sh',
  'curl|sh',
  'wget | sh',
  'wget|sh',
  'curl | bash',
  'curl|bash',
  'wget | bash',
  'wget|bash',
  ':(){',
  'fork bomb',
  'diskutil erase',
  'nvram ',
  'sudo ',
  'doas ',
  'eval ',
  'source ',
  '. /'
]

const SHELL_INTERPRETERS = new Set(['bash', 'sh', 'zsh', 'dash', '/bin/bash', '/bin/sh', '/bin/zsh'])
const SCRIPT_INTERPRETERS = new Set(['python', 'python3', 'python2', 'node', 'nodejs', 'ruby', 'perl', 'php'])

/** Split on shell chain operators with single/double-quote awareness (SafeBash.segments). */
export function splitSegments(command: string): string[] {
  const parts: string[] = []
  let current = ''
  let inSingle = false
  let inDouble = false
  let escape = false
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i] as string
    if (escape) {
      current += ch
      escape = false
      continue
    }
    if (ch === '\\' && (inSingle || inDouble)) {
      current += ch
      escape = true
      continue
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle
      current += ch
      continue
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble
      current += ch
      continue
    }
    if (!inSingle && !inDouble) {
      if (command.startsWith('&&', i) || command.startsWith('||', i)) {
        const trimmed = current.trim()
        if (trimmed) parts.push(trimmed)
        current = ''
        i += 1
        continue
      }
      if (ch === ';' || ch === '|' || ch === '\n') {
        const trimmed = current.trim()
        if (trimmed) parts.push(trimmed)
        current = ''
        continue
      }
    }
    current += ch
  }
  const trimmed = current.trim()
  if (trimmed) parts.push(trimmed)
  return parts.length === 0 ? [command.trim()] : parts
}

/** Quote-aware tokenizer: splits on whitespace outside quotes, strips matching quotes. */
export function tokenize(segment: string): string[] {
  const tokens: string[] = []
  let current = ''
  let inSingle = false
  let inDouble = false
  let escape = false
  const flush = (): void => {
    if (current) {
      tokens.push(current)
      current = ''
    }
  }
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i] as string
    if (escape) {
      current += ch
      escape = false
      continue
    }
    if (ch === '\\' && (inSingle || inDouble)) {
      escape = true
      continue
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle
      continue
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble
      continue
    }
    if (!inSingle && !inDouble && /\s/.test(ch)) {
      flush()
      continue
    }
    current += ch
  }
  flush()
  return tokens
}

function baseName(token: string): string {
  const unified = token.replace(/\\/g, '/')
  const slash = unified.lastIndexOf('/')
  if (slash === -1) return token
  const base = unified.slice(slash + 1)
  return base || token
}

/** `VAR=value` tokens that precede a command (`FOO=1 rm …`) — SafeBash.isAssignmentToken. */
function isAssignmentToken(token: string): boolean {
  return !token.startsWith('-') && token.includes('=') && token.indexOf('=') > 0
}

function dropLeadingAssignments(tokens: string[]): string[] {
  let index = 0
  while (index < tokens.length && isAssignmentToken(tokens[index] as string)) index += 1
  return index === 0 ? tokens : tokens.slice(index)
}

/** basename on the primary, after any leading assignments (SafeBash.basenamePrimary). */
function normalizePrimary(tokens: string[]): string[] {
  const stripped = dropLeadingAssignments(tokens)
  if (stripped.length === 0) return stripped
  return [baseName(stripped[0] as string), ...stripped.slice(1)]
}

/** Peel light wrappers (`env`, `nohup`, `timeout …`) so classification sees the real primary. */
export function peelWrappers(input: string[]): string[] {
  let tokens = normalizePrimary(input)
  while (tokens.length > 0) {
    const first = (tokens[0] as string).toLowerCase()
    if (!WRAPPERS.has(first)) break
    const probe = tokens.slice(1)
    if (first === 'timeout') {
      while (probe.length > 0 && (probe[0] as string).startsWith('-')) probe.shift()
      if (probe.length > 0 && !(probe[0] as string).startsWith('-')) probe.shift()
    } else if (first === 'xargs') {
      while (probe.length > 0 && (probe[0] as string).startsWith('-')) {
        const head = probe.shift() as string
        if (['-n', '-P', '-s', '-I', '-E', '-e', '-L', '-l'].includes(head) && probe.length > 0 && !(probe[0] as string).startsWith('-')) {
          probe.shift()
        }
      }
    } else if (first === 'nice') {
      while (probe.length > 0) {
        const head = probe[0] as string
        if (head === '-n' || head === '--adjustment') {
          probe.shift()
          if (probe.length > 0 && !(probe[0] as string).startsWith('-')) probe.shift()
          continue
        }
        if (head.startsWith('-')) {
          probe.shift()
          continue
        }
        break
      }
    } else {
      // `env`/`nohup`/`command` style wrappers: skip flags and `KEY=value` operands.
      while (probe.length > 0) {
        const head = probe[0] as string
        if (head.startsWith('-')) {
          probe.shift()
          continue
        }
        if (isAssignmentToken(head)) {
          probe.shift()
          continue
        }
        break
      }
    }
    if (probe.length === 0) break
    tokens = normalizePrimary(probe)
  }
  return tokens
}

function peelGitGlobalOptions(tokens: string[]): string[] {
  if ((tokens[0] ?? '').toLowerCase() !== 'git') return tokens
  let i = 1
  const takesValue = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace', '--config-env', '--exec-path'])
  while (i < tokens.length) {
    const t = (tokens[i] as string).toLowerCase()
    if (takesValue.has(t)) {
      i += 2
      continue
    }
    if (
      t.startsWith('--git-dir=') ||
      t.startsWith('--work-tree=') ||
      t.startsWith('--namespace=') ||
      t.startsWith('--config-env=') ||
      t.startsWith('--exec-path=')
    ) {
      i += 1
      continue
    }
    if (t === '-p' || t === '-P' || t === '--paginate' || t === '--no-pager' || t === '--bare') {
      i += 1
      continue
    }
    break
  }
  if (i <= 1) return tokens
  return i >= tokens.length ? ['git'] : ['git', ...tokens.slice(i)]
}

function matchesCommandPrefix(command: string, prefix: string): boolean {
  const c = command.trim().toLowerCase()
  const p = prefix.trim().toLowerCase()
  if (!p) return false
  if (c === p) return true
  if (!c.startsWith(p)) return false
  const next = c[p.length] as string
  return /\s/.test(next) || next === ';' || next === '|' || next === '&'
}

function substitutionPayloads(segment: string): string[] {
  const payloads: string[] = []
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]
    if (ch === '$' && segment[i + 1] === '(') {
      const end = segment.indexOf(')', i + 2)
      if (end !== -1) {
        payloads.push(segment.slice(i + 2, end))
        i = end
      }
    } else if (ch === '`') {
      const end = segment.indexOf('`', i + 1)
      if (end !== -1) {
        payloads.push(segment.slice(i + 1, end))
        i = end
      }
    }
  }
  return payloads
}

function nestedShellPayload(tokens: string[]): string | null {
  const primary = baseName(tokens[0] ?? '').toLowerCase()
  if (!SHELL_INTERPRETERS.has(primary) && !SHELL_INTERPRETERS.has(primary)) return null
  const flag = tokens.findIndex((token) => token === '-c')
  if (flag === -1) return null
  return tokens[flag + 1] ?? null
}

function nestedScriptPayload(tokens: string[]): string | null {
  const primary = baseName(tokens[0] ?? '').toLowerCase()
  if (!SCRIPT_INTERPRETERS.has(primary)) return null
  const flag = tokens.findIndex((token) => token === '-c' || token === '-e')
  if (flag === -1) return null
  return tokens[flag + 1] ?? null
}

function payloadLooksDangerous(payload: string): boolean {
  return isDangerousCommand(payload)
}

/** True when any chained segment is a known-dangerous command (SafeBash.isDangerous). */
export function isDangerousCommand(command: string): boolean {
  const segments = splitSegments(command)
  if (segments.length === 0) return false
  return segments.some((segment) => isDangerousSegment(segment))
}

function isDangerousSegment(segment: string): boolean {
  if (substitutionPayloads(segment).some((payload) => isDangerousCommand(payload))) return true
  let tokens = peelWrappers(tokenize(segment))
  tokens = peelGitGlobalOptions(tokens)
  if (tokens.length === 0) return false
  // Nested interpreter payloads (`bash -c '…'`, `python -c '…'`): classify recursively.
  const nestedShell = nestedShellPayload(tokens)
  if (nestedShell && isDangerousCommand(nestedShell)) return true
  const nestedScript = nestedScriptPayload(tokens)
  if (nestedScript && payloadLooksDangerous(nestedScript)) return true

  const joined = tokens.join(' ').toLowerCase()
  if (DANGEROUS_PREFIXES.some((prefix) => matchesCommandPrefix(joined, prefix))) return true
  const lower = segment.toLowerCase()
  if (DANGEROUS_PATTERNS.some((pattern) => lower.includes(pattern))) return true
  return /\brm\b.*\s-[a-z]*r/.test(lower)
}

/**
 * Stable 1–2 token prefix for approval suggestions (`git status`, `npm run`,
 * `docker compose`) — CommandPrefixNormalizer.prefix(for:).
 */
export function commandPrefix(command: string): string | null {
  const trimmed = command.trim()
  if (!trimmed) return null
  const segments = splitSegments(trimmed)
  const first = segments[0]
  if (!first) return null
  const tokens = peelWrappers(tokenize(first))
  const primaryRaw = tokens[0]
  if (!primaryRaw) return null
  const primary = baseName(primaryRaw).toLowerCase()
  const rest = tokens.slice(1)
  switch (primary) {
    case 'git':
    case 'kubectl': {
      const sub = rest.find((token) => !token.startsWith('-'))
      return sub ? `${primary} ${sub}` : primary
    }
    case 'npm':
    case 'pnpm':
    case 'yarn':
    case 'bun': {
      const verb = rest[0]
      if (verb === 'run' || verb === 'run-script') return `${primary} run`
      const sub = rest.find((token) => !token.startsWith('-'))
      return sub ? `${primary} ${sub}` : primary
    }
    case 'docker': {
      const sub = rest[0]
      if (sub === 'compose') return 'docker compose'
      const sub2 = rest.find((token) => !token.startsWith('-'))
      return sub2 ? `docker ${sub2}` : primary
    }
    default:
      return primary
  }
}

/**
 * The AgentCore rule suggestion for a shell approval: an allow rule for the command's
 * stable prefix. Dangerous commands get none — never suggest remembering them.
 */
export function suggestedAllowPrefix(command: string | undefined): string | null {
  const trimmed = command?.trim() ?? ''
  if (!trimmed) return null
  if (isDangerousCommand(trimmed)) return null
  return commandPrefix(trimmed)
}
