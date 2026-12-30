import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn),
    on: () => undefined,
    removeHandler: (channel: string) => handlers.delete(channel),
    removeAllListeners: () => undefined
  },
  clipboard: { writeText: () => undefined },
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
  shell: { openExternal: async () => undefined }
}))

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  handlers.clear()
})

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function baseSession(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const id = String(overrides.id ?? 's-move')
  return {
    id,
    title: 'Move me',
    projectId: 'unbound',
    projectRoot: `/tmp/vc2-store/scratch/${id}`,
    workdir: `/tmp/vc2-store/scratch/${id}`,
    worktree: null,
    backend: { kind: 'ollama' },
    modelId: null,
    modes: { think: 'off', verbose: 'standard', focus: false, permission: 'approve' },
    createdAt: 1,
    updatedAt: 2,
    preview: '',
    turns: 0,
    ...overrides
  }
}

async function setup(): Promise<{
  dir: string
  projectRoot: string
  projectId: string
  events: Array<{ channel: string; payload: unknown }>
  dispose: () => void
}> {
  const dir = tempDir('vibecode2-workspace-features-')
  const projectRoot = tempDir('vibecode2-project-features-')
  const events: Array<{ channel: string; payload: unknown }> = []
  const win = {
    isDestroyed: () => false,
    webContents: { send: (channel: string, payload: unknown) => events.push({ channel, payload }) }
  }
  const { registerWorkspaceIpc } = await import('../src/main/workspace-ipc')
  const ipc = registerWorkspaceIpc({ storeDir: dir, getWindow: () => win as never })
  const added = (await handlers.get('workspace:project:add')!({}, projectRoot)) as {
    ok: boolean
    project?: { id: string }
  }
  if (!added.ok || !added.project) throw new Error('project add failed')
  return { dir, projectRoot, projectId: added.project.id, events, dispose: () => ipc.dispose() }
}

describe('workspace feature fixes', () => {
  it('rebinds an unbound chat to a bound project through workspace:session:move', async () => {
    const env = await setup()
    try {
      const scratch = join(env.dir, 'scratch', 's-move')
      mkdirSync(scratch, { recursive: true })
      const record = baseSession({ projectRoot: scratch, workdir: scratch })
      expect(await handlers.get('workspace:session:put')!({}, { record }, undefined)).toBe(true)
      const moved = (await handlers.get('workspace:session:move')!({}, { sessionId: 's-move', projectId: env.projectId })) as {
        ok: boolean
        session?: { projectId: string; projectRoot: string; workdir: string; worktree: unknown }
      }
      expect(moved).toMatchObject({
        ok: true,
        session: { projectId: env.projectId, projectRoot: env.projectRoot, workdir: env.projectRoot, worktree: null }
      })
      const loaded = handlers.get('workspace:load')!({}, undefined) as {
        sessions: Array<{ id: string; projectId: string; projectRoot: string }>
      }
      expect(loaded.sessions.find((entry) => entry.id === 's-move')).toMatchObject({
        projectId: env.projectId,
        projectRoot: env.projectRoot
      })
    } finally {
      env.dispose()
    }
  })

  it('persists automations in the store, emits due events for the bound chat and records outcomes', async () => {
    const env = await setup()
    try {
      const record = baseSession({
        id: 's-auto',
        projectId: env.projectId,
        projectRoot: env.projectRoot,
        workdir: env.projectRoot
      })
      expect(await handlers.get('workspace:session:put')!({}, { record }, undefined)).toBe(true)
      const task = {
        id: 'a-auto',
        name: 'Sweep',
        prompt: 'Run tests',
        frequency: 'every',
        everyMinutes: 60,
        enabled: true,
        createdAt: 1,
        sessionId: 's-auto',
        projectId: env.projectId,
        projectRoot: env.projectRoot,
        runs: []
      }
      expect(await handlers.get('workspace:automations:save')!({}, [task])).toBe(true)
      const listed = (await handlers.get('workspace:automations:list')!({}, undefined)) as Array<{ id: string; prompt: string }>
      expect(listed).toEqual([expect.objectContaining({ id: 'a-auto', prompt: 'Run tests' })])
      const ran = (await handlers.get('workspace:automations:run-now')!({}, 'a-auto')) as { ok: boolean; runId?: string }
      expect(ran.ok).toBe(true)
      expect(ran.runId).toBeTruthy()
      const due = env.events.find((entry) => entry.channel === 'workspace:automation:due')?.payload as {
        automation: { id: string; sessionId: string }
        runId: string
        sessionId: string
      }
      expect(due).toMatchObject({ automation: { id: 'a-auto', sessionId: 's-auto' }, sessionId: 's-auto' })
      expect(
        await handlers.get('workspace:automations:complete')!({}, {
          id: 'a-auto',
          runId: due.runId,
          ok: true
        })
      ).toBe(true)
      const after = (await handlers.get('workspace:automations:list')!({}, undefined)) as Array<{
        runs?: Array<{ status: string }>
      }>
      expect(after[0]?.runs?.at(-1)?.status).toBe('completed')
    } finally {
      env.dispose()
    }
  })

  it('indexes transcript blocks with FTS and returns multiple ranked hits with turn anchors', async () => {
    const env = await setup()
    try {
      const record = baseSession({
        id: 's-search',
        projectId: env.projectId,
        projectRoot: env.projectRoot,
        workdir: env.projectRoot
      })
      const conversation = {
        version: 1,
        id: 's-search',
        savedAt: 10,
        blocks: [
          { id: 'b1', kind: 'user', turnId: 'turn-a', content: 'Please search for the ALPHA_NEEDLE in this repo.' },
          { id: 'b2', kind: 'assistant', turnId: 'turn-a', content: 'Found ALPHA_NEEDLE in src/app.ts.' },
          { id: 'b3', kind: 'user', turnId: 'turn-b', content: 'Anything else about ALPHA_NEEDLE?' }
        ]
      }
      expect(await handlers.get('workspace:session:put')!({}, { record, conversation })).toBe(true)
      const results = (await handlers.get('workspace:search')!({}, 'ALPHA_NEEDLE')) as Array<{
        sessionId: string
        blockId: string
        turnId?: string
        snippet: string
      }>
      expect(results.length).toBeGreaterThanOrEqual(2)
      expect(results.map((entry) => entry.turnId)).toEqual(expect.arrayContaining(['turn-a', 'turn-b']))
      expect(results.every((entry) => entry.sessionId === 's-search')).toBe(true)
    } finally {
      env.dispose()
    }
  })

  it('runs a real PTY terminal with raw input, resize and persistent output history', async () => {
    const env = await setup()
    try {
      const output: string[] = []
      const sender = {
        isDestroyed: () => false,
        send: (channel: string, payload: { data?: string }) => {
          if (channel === 'workspace:terminal:data' && typeof payload.data === 'string') output.push(payload.data)
        }
      }
      const started = (await handlers.get('workspace:terminal:start')!({ sender }, env.projectRoot)) as {
        ok: boolean
        id?: string
      }
      expect(started.ok).toBe(true)
      expect(started.id).toBeTruthy()
      expect(await handlers.get('workspace:terminal:resize')!({}, started.id, 100, 30)).toBe(true)
      expect(await handlers.get('workspace:terminal:input')!({}, started.id, 'echo TERM_READY\n')).toBe(true)
      const deadline = Date.now() + 5000
      while (!output.join('').includes('TERM_READY') && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 40))
      }
      expect(output.join('')).toContain('TERM_READY')
      expect(await handlers.get('workspace:terminal:stop')!({}, started.id)).toBe(true)
    } finally {
      env.dispose()
    }
  })
})
