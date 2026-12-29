import { chmodSync, mkdirSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const pageBytes = 1024 * 1024
const streamBytes = 256 * 1024

/** A cursor acknowledges all events through that row, scoped to one stored chat. */
export class AcpEvents {
  private database?: DatabaseSync
  constructor(private readonly root: string) {}

  private db(): DatabaseSync {
    if (this.database) return this.database
    mkdirSync(this.root, { recursive: true })
    const file = join(this.root, 'acp-events.sqlite')
    const db = new DatabaseSync(file)
    chmodSync(file, 0o600)
    db.exec(`CREATE TABLE IF NOT EXISTS events (
      session TEXT NOT NULL, cursor INTEGER NOT NULL, body TEXT NOT NULL,
      PRIMARY KEY(session, cursor)) WITHOUT ROWID`)
    this.database = db
    return db
  }

  append(session: string, update: Record<string, unknown>): number {
    const body = JSON.stringify(update)
    if (Buffer.byteLength(body) > pageBytes) throw new Error('ACP event exceeds replay page size')
    const row = this.db().prepare(`INSERT INTO events(session,cursor,body)
      SELECT ?, COALESCE(MAX(cursor), 0) + 1, ? FROM events WHERE session = ? RETURNING cursor`).get(session, body, session)
    return Number(row!.cursor)
  }

  replay(session: string, after: number) {
    const events: Array<{ cursor: number; update: unknown }> = []
    let cursor = after
    let bytes = 0
    const rows = this.db().prepare('SELECT cursor,body FROM events WHERE session=? AND cursor>? ORDER BY cursor LIMIT 129')
    for (const row of rows.iterate(session, after)) {
      const body = String(row.body)
      bytes += Buffer.byteLength(body)
      if (events.length >= 128 || bytes > pageBytes) return { events, cursor, hasMore: true }
      cursor = Number(row.cursor)
      events.push({ cursor, update: JSON.parse(body) })
    }
    return { events, cursor, hasMore: false }
  }

  close(): void { this.database?.close(); this.database = undefined }
}

/** Never queue a second unbounded copy in memory. A slow reader resumes from its last SSE id. */
export function writeAcpFrame(res: ServerResponse, frame: string): void {
  if (res.destroyed || res.writableEnded) return
  if (res.writableLength + Buffer.byteLength(frame) > streamBytes) { res.destroy(); return }
  res.write(frame)
}
