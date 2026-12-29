import { chmodSync, mkdirSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const pageBytes = 1024 * 1024
const streamBytes = 256 * 1024

/** A cursor acknowledges all events through that row, scoped to one stored chat. */
export class AcpEvents {
  private database?: DatabaseSync
  constructor(
    private readonly root: string,
    private readonly maxEvents = 2000
  ) {}

  private db(): DatabaseSync {
    if (this.database) return this.database
    mkdirSync(this.root, { recursive: true })
    const file = join(this.root, 'acp-events.sqlite')
    const db = new DatabaseSync(file)
    chmodSync(file, 0o600)
    db.exec(`CREATE TABLE IF NOT EXISTS events (
      session TEXT NOT NULL, cursor INTEGER NOT NULL, body TEXT NOT NULL,
      PRIMARY KEY(session, cursor)) WITHOUT ROWID`)
    db.exec(`CREATE TABLE IF NOT EXISTS session_meta (
      session TEXT PRIMARY KEY, prunedThrough INTEGER NOT NULL)`)
    this.database = db
    return db
  }

  append(session: string, update: Record<string, unknown>): number {
    const body = JSON.stringify(update)
    if (Buffer.byteLength(body) > pageBytes) throw new Error('ACP event exceeds replay page size')
    const db = this.db()
    const row = db.prepare(`INSERT INTO events(session,cursor,body)
      SELECT ?, COALESCE(MAX(cursor), 0) + 1, ? FROM events WHERE session = ? RETURNING cursor`).get(session, body, session)
    const cursor = Number(row!.cursor)
    if (this.maxEvents > 0) {
      const cutoff = db
        .prepare('SELECT cursor FROM events WHERE session=? ORDER BY cursor DESC LIMIT 1 OFFSET ?')
        .get(session, this.maxEvents)
      if (cutoff) {
        const through = Number(cutoff.cursor)
        db.prepare('DELETE FROM events WHERE session=? AND cursor<=?').run(session, through)
        db.prepare(`INSERT INTO session_meta(session, prunedThrough) VALUES(?, ?)
          ON CONFLICT(session) DO UPDATE SET prunedThrough=MAX(prunedThrough, excluded.prunedThrough)`)
          .run(session, through)
      }
    }
    return cursor
  }

  replay(session: string, after: number) {
    const db = this.db()
    const events: Array<{ cursor: number; update: unknown }> = []
    let cursor = after
    let bytes = 0
    const prunedRow = db.prepare('SELECT prunedThrough FROM session_meta WHERE session=?').get(session)
    const prunedThrough = prunedRow ? Number(prunedRow.prunedThrough) : 0
    const reset = after < prunedThrough
    const rows = db.prepare('SELECT cursor,body FROM events WHERE session=? AND cursor>? ORDER BY cursor LIMIT 129')
    for (const row of rows.iterate(session, after)) {
      const body = String(row.body)
      bytes += Buffer.byteLength(body)
      if (events.length >= 128 || bytes > pageBytes) {
        return { events, cursor, hasMore: true, ...(reset ? { reset: true, prunedThrough } : {}) }
      }
      cursor = Number(row.cursor)
      events.push({ cursor, update: JSON.parse(body) })
    }
    return { events, cursor, hasMore: false, ...(reset ? { reset: true, prunedThrough } : {}) }
  }

  deleteSession(session: string): void {
    const db = this.db()
    db.prepare('DELETE FROM events WHERE session=?').run(session)
    db.prepare('DELETE FROM session_meta WHERE session=?').run(session)
  }

  close(): void { this.database?.close(); this.database = undefined }
}

/** Never queue a second unbounded copy in memory. A slow reader resumes from its last SSE id. */
export function writeAcpFrame(res: ServerResponse, frame: string): void {
  if (res.destroyed || res.writableEnded) return
  if (res.writableLength + Buffer.byteLength(frame) > streamBytes) { res.destroy(); return }
  res.write(frame)
}
