// Persistent SQLite FTS5 index over VibeCode2's stored conversations. Main owns the
// index file; writes/deletes keep it in sync and search returns ranked block-level hits.
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import type { WorkspaceStore } from '@modules/projects'

export interface IndexedSearchHit {
  sessionId: string
  title: string
  updatedAt: number
  snippet: string
  blockId: string
  turnId?: string
}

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

function snippetAround(text: string, terms: readonly string[]): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const lower = flat.toLowerCase()
  let index = -1
  for (const term of terms) {
    const found = lower.indexOf(term.toLowerCase())
    if (found >= 0 && (index < 0 || found < index)) index = found
  }
  if (index < 0) return flat.slice(0, 160)
  const termLength = terms.find((term) => lower.indexOf(term.toLowerCase()) === index)?.length ?? 1
  const start = Math.max(0, index - 56)
  const end = Math.min(flat.length, index + termLength + 110)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}

function queryTerms(raw: string): string[] {
  return raw
    .trim()
    .toLowerCase()
    .split(/[^\p{L}\p{N}_.-]+/u)
    .map((token) => token.replace(/["*]/g, '').trim())
    .filter((token) => token.length > 0)
    .slice(0, 8)
}

function ftsExpression(terms: readonly string[]): string {
  return terms.map((term) => `"${term.replace(/"/g, '""')}"*`).join(' AND ')
}

export class ConversationSearchIndex {
  private db: DatabaseSync
  private closed = false

  constructor(
    private readonly storeDir: string,
    private readonly store?: WorkspaceStore
  ) {
    this.db = new DatabaseSync(join(storeDir, 'search.sqlite'))
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS docs(
        rowid INTEGER PRIMARY KEY AUTOINCREMENT,
        session TEXT NOT NULL,
        block TEXT NOT NULL,
        turn TEXT,
        kind TEXT,
        text TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS docs_session ON docs(session);
      CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(text, tokenize='unicode61');
      CREATE TABLE IF NOT EXISTS indexed(session TEXT PRIMARY KEY, saved_at INTEGER NOT NULL);
    `)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    try {
      this.db.close()
    } catch {
      // best effort
    }
  }

  private deleteSession(sessionId: string): void {
    const rows = this.db.prepare('SELECT rowid FROM docs WHERE session = ?').all(sessionId) as Array<{ rowid: number }>
    const delFts = this.db.prepare('DELETE FROM docs_fts WHERE rowid = ?')
    for (const row of rows) delFts.run(row.rowid)
    this.db.prepare('DELETE FROM docs WHERE session = ?').run(sessionId)
    this.db.prepare('DELETE FROM indexed WHERE session = ?').run(sessionId)
  }

  reindexSession(sessionId: string): void {
    if (this.closed) return
    const conversation = this.store?.readConversation(sessionId) ?? null
    this.deleteSession(sessionId)
    if (!conversation) return
    const insertDoc = this.db.prepare(
      'INSERT INTO docs(session, block, turn, kind, text) VALUES (?, ?, ?, ?, ?)'
    )
    const insertFts = this.db.prepare('INSERT INTO docs_fts(rowid, text) VALUES (?, ?)')
    this.db.exec('BEGIN')
    try {
      for (const block of conversation.blocks as Array<Record<string, unknown>>) {
        if (!block || typeof block !== 'object') continue
        const blockId = typeof block.id === 'string' ? block.id : ''
        if (!blockId) continue
        const text = textFromValue(block).trim()
        if (!text) continue
        const turn = typeof block.turnId === 'string' ? block.turnId : null
        const kind = typeof block.kind === 'string' ? block.kind : null
        const result = insertDoc.run(sessionId, blockId, turn, kind, text.slice(0, 64_000))
        insertFts.run(Number(result.lastInsertRowid), text.slice(0, 64_000))
      }
      this.db.prepare('INSERT OR REPLACE INTO indexed(session, saved_at) VALUES (?, ?)').run(
        sessionId,
        conversation.savedAt ?? 0
      )
      this.db.exec('COMMIT')
    } catch {
      this.db.exec('ROLLBACK')
    }
  }

  removeSession(sessionId: string): void {
    if (this.closed) return
    this.deleteSession(sessionId)
  }

  /** Incrementally bring the index in line with the store (startup / after external edits). */
  sync(store: WorkspaceStore): void {
    if (this.closed) return
    const sessions = store.readSessions()
    const known = new Map(
      (this.db.prepare('SELECT session, saved_at FROM indexed').all() as Array<{ session: string; saved_at: number }>).map(
        (row) => [row.session, row.saved_at]
      )
    )
    const live = new Set<string>()
    for (const session of sessions) {
      live.add(session.id)
      const conversation = store.readConversation(session.id)
      if (!conversation) continue
      const savedAt = conversation.savedAt ?? 0
      if (known.get(session.id) === savedAt) continue
      this.reindexSession(session.id)
    }
    for (const id of known.keys()) {
      if (!live.has(id)) this.deleteSession(id)
    }
  }

  search(store: WorkspaceStore, rawQuery: string, limit = 20): IndexedSearchHit[] {
    const query = rawQuery.trim()
    const terms = queryTerms(query)
    if (this.closed || terms.length === 0 || query.length > 200) return []
    // Incremental writes keep the index current; sync() runs at startup (and in tests).
    const sessions = new Map(store.readSessions().map((session) => [session.id, session]))
    let rows: Array<{ session: string; block: string; turn: string | null; text: string; rank: number }>
    try {
      rows = this.db
        .prepare(
          `SELECT d.session AS session, d.block AS block, d.turn AS turn, d.text AS text,
                  bm25(docs_fts) AS rank
             FROM docs_fts JOIN docs d ON d.rowid = docs_fts.rowid
            WHERE docs_fts MATCH ?
            ORDER BY rank
            LIMIT ?`
        )
        .all(ftsExpression(terms), Math.max(1, Math.min(100, limit))) as typeof rows
    } catch {
      return []
    }
    const out: IndexedSearchHit[] = []
    for (const row of rows) {
      const session = sessions.get(row.session)
      if (!session) continue
      out.push({
        sessionId: row.session,
        title: session.title,
        updatedAt: session.updatedAt,
        snippet: snippetAround(row.text, terms),
        blockId: row.block,
        ...(row.turn ? { turnId: row.turn } : {})
      })
    }
    return out
  }
}
