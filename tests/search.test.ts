import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WorkspaceStore, searchConversations, type SessionRecord } from '@modules/projects'

const dirs: string[] = []
function tempStore(): WorkspaceStore {
  const dir = mkdtempSync(join(tmpdir(), 'vibecode2-search-'))
  dirs.push(dir)
  return new WorkspaceStore(dir)
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function session(id: string, title: string, updatedAt: number): SessionRecord {
  return {
    id,
    title,
    projectId: 'p-1',
    projectRoot: '/tmp/project',
    workdir: '/tmp/project',
    worktree: null,
    backend: { kind: 'ollama', baseURL: 'http://127.0.0.1:11434/v1' },
    modelId: 'qwen3-8b',
    modes: { think: 'high', verbose: 'standard', focus: false, permission: 'build' },
    createdAt: 1000,
    updatedAt,
    preview: '',
    turns: 1
  }
}

describe('conversation search', () => {
  it('finds transcript content across sessions, newest first, with a bounded snippet', () => {
    const store = tempStore()
    store.writeSessions([session('s-1', 'Older chat', 1000), session('s-2', 'Newer chat', 2000)])
    store.writeConversation({
      version: 1,
      id: 's-1',
      savedAt: 1000,
      blocks: [{ id: 'b-1', kind: 'user', turnId: 't1', content: 'Please inspect the flux capacitor wiring' }]
    })
    store.writeConversation({
      version: 1,
      id: 's-2',
      savedAt: 2000,
      blocks: [
        { id: 'b-2', kind: 'assistant', turnId: 't2', content: 'The FLUX CAPACITOR is fine.' },
        { id: 'b-3', kind: 'tool', turnId: 't2', label: 'grep', output: 'more flux capacitor details' }
      ]
    })
    const results = searchConversations(store, 'flux capacitor')
    expect(results.map((result) => result.sessionId)).toEqual(['s-2', 's-1'])
    expect(results[0]).toMatchObject({ title: 'Newer chat', blockId: 'b-2' })
    expect(results[0]!.snippet.toLowerCase()).toContain('flux capacitor')
    expect(searchConversations(store, 'f').length).toBe(0)
    expect(searchConversations(store, 'nonexistent')).toEqual([])
  })
})
