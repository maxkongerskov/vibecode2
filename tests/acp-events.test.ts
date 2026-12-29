import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AcpEvents } from '../src/main/acp-events'

describe('AcpEvents retention', () => {
  it('bounds journal size, flags reset for pruned cursors, and deletes a session', () => {
    const root = mkdtempSync(join(tmpdir(), 'acp-events-retention-'))
    const events = new AcpEvents(root, 3)
    try {
      for (let n = 1; n <= 4; n++) events.append('chat', { n })
      const page = events.replay('chat', 0)
      expect(page.events.map((entry) => entry.cursor)).toEqual([2, 3, 4])
      expect(page).toMatchObject({ reset: true, prunedThrough: 1, hasMore: false })
      const resumed = events.replay('chat', 1)
      expect(resumed.events.map((entry) => entry.cursor)).toEqual([2, 3, 4])
      expect(resumed).not.toHaveProperty('reset')
      events.deleteSession('chat')
      expect(events.replay('chat', 0)).toEqual({ events: [], cursor: 0, hasMore: false })
    } finally {
      events.close()
      rmSync(root, { recursive: true, force: true })
    }
  })
})
