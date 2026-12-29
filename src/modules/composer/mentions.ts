// @file/@folder/@diff/@staged context references in the composer.
// Pure helpers only; main performs the actual bounded reads and git commands.

export interface MentionQuery {
  /** Index of the `@` in the draft. */
  start: number
  query: string
}

const MENTION_ROOT_RE = /(^|\s)@([^\s@]*)$/

/** The trailing `@token` being typed, if any. */
export function mentionQuery(value: string): MentionQuery | null {
  const match = MENTION_ROOT_RE.exec(value)
  if (!match) return null
  const start = match.index + match[1]!.length
  return { start, query: match[2]!.toLowerCase() }
}

/** Filter the workspace index for the mention menu: prefix matches first, then substring. */
export function matchingFiles(files: readonly string[], query: string, limit = 8): string[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return files.slice(0, limit)
  const prefix: string[] = []
  const contains: string[] = []
  for (const file of files) {
    const lower = file.toLowerCase()
    if (lower.startsWith(needle)) prefix.push(file)
    else if (lower.includes(needle)) contains.push(file)
    if (prefix.length >= limit) break
  }
  return [...prefix, ...contains].slice(0, limit)
}

/** Replace the trailing `@token` with the chosen path plus a trailing space. */
export function applyMention(value: string, mention: MentionQuery, path: string): string {
  const prefix = value.slice(0, mention.start)
  return `${prefix}@${path} `
}

const REF_RE = /(^|\s)@((?:file|folder):[^\s@]+|diff|staged|[^\s@]+)/g

export interface ContextRefMatch {
  /** Ref without the leading @ (e.g. `src/app.ts`, `file:src/app.ts:1-20`, `diff`). */
  ref: string
  raw: string
  index: number
}

/** Extract explicit @context refs from a draft (ignoring email-like `a@b` tokens). */
export function extractContextRefs(text: string): ContextRefMatch[] {
  const out: ContextRefMatch[] = []
  const seen = new Set<string>()
  REF_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = REF_RE.exec(text)) !== null) {
    let ref = match[2]!
    // Trim sentence punctuation that is almost never part of a path.
    ref = ref.replace(/[.,;!?]+$/, '')
    if (!ref || seen.has(ref)) continue
    seen.add(ref)
    out.push({ ref, raw: `@${ref}`, index: match.index + match[1]!.length })
  }
  return out
}

export interface ContextRefExpansion {
  ok: boolean
  label: string
  content?: string
  error?: string
}

/** Ask the host to expand every ref and append successful content to the model message. */
export async function expandContextRefs(
  text: string,
  expand: (ref: string) => Promise<ContextRefExpansion>
): Promise<{ text: string; attached: number }> {
  const refs = extractContextRefs(text)
  if (refs.length === 0) return { text, attached: 0 }
  const sections: string[] = []
  for (const ref of refs) {
    try {
      const result = await expand(ref.ref)
      if (result.ok && result.content !== undefined) {
        sections.push(`${result.label}:\n${result.content}`)
      }
    } catch {
      // A failed ref leaves the user's literal text untouched.
    }
  }
  if (sections.length === 0) return { text, attached: 0 }
  return {
    text: `${text.trimEnd()}\n\n--- Attached Context ---\n${sections.join('\n\n')}`,
    attached: sections.length
  }
}
