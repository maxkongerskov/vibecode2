// Full-text search across stored VibeCode2 conversations. Main reads only VibeCode2's
// own store; snippets are bounded and escape-free (plain text for the sidebar).
import type { WorkspaceStore } from './store'

export interface SessionSearchResult {
  sessionId: string
  title: string
  updatedAt: number
  snippet: string
  blockId?: string
  turnId?: string
}

const MAX_QUERY_LENGTH = 200
const MAX_RESULTS = 10

function textFromValue(value: unknown, depth = 0): string {
  if (depth > 5 || value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return ''
  if (Array.isArray(value)) return value.map((entry) => textFromValue(entry, depth + 1)).filter(Boolean).join('\n')
  if (typeof value === 'object') {
    const out: string[] = []
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'id' || key === 'timestamp' || key === 'kind' || key === 'turnId' || key === 'status') continue
      const text = textFromValue(entry, depth + 1)
      if (text) out.push(text)
    }
    return out.join('\n')
  }
  return ''
}

function snippetAround(text: string, needle: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const index = flat.toLowerCase().indexOf(needle)
  if (index < 0) return flat.slice(0, 140)
  const start = Math.max(0, index - 48)
  const end = Math.min(flat.length, index + needle.length + 92)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < flat.length ? '…' : ''
  return `${prefix}${flat.slice(start, end)}${suffix}`
}

/** Search session transcript blocks for a literal case-insensitive query. */
export function searchConversations(
  store: WorkspaceStore,
  rawQuery: string,
  limit = MAX_RESULTS
): SessionSearchResult[] {
  const query = rawQuery.trim().toLowerCase()
  if (query.length < 2 || query.length > MAX_QUERY_LENGTH) return []
  const sessions = store
    .readSessions()
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const results: SessionSearchResult[] = []
  for (const session of sessions) {
    if (results.length >= limit) break
    const conversation = store.readConversation(session.id)
    if (!conversation) continue
    const blocks = Array.isArray(conversation.blocks) ? conversation.blocks : []
    let found: SessionSearchResult | null = null
    for (const block of blocks) {
      const text = textFromValue(block)
      if (!text || !text.toLowerCase().includes(query)) continue
      const record = block as { id?: unknown; turnId?: unknown }
      found = {
        sessionId: session.id,
        title: session.title,
        updatedAt: session.updatedAt,
        snippet: snippetAround(text, query),
        ...(typeof record.id === 'string' ? { blockId: record.id } : {}),
        ...(typeof record.turnId === 'string' ? { turnId: record.turnId } : {})
      }
      break
    }
    if (found) results.push(found)
  }
  return results
}
