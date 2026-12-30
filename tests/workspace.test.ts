// Phase 6: the renderer-side workspace store (WorkspaceController) over a fake
// WorkspaceBridge — projects, chats, per-project mode memory, settings, worktree flows,
// persistence checkpoints — plus DeskController's restore/modesKey support and
// hydrateTranscript. The real IPC + store + git are exercised in projects.test.ts and
// the Phase-6 Electron smoke.
import { afterEach, describe, expect, it } from 'vitest'
import type { BackendConfig } from '@modules/protocol'
import { DEFAULT_MODES, modesStorageKey, parseModes, serializeModes } from '@modules/modes'
import {
  DeskController,
  WorkspaceController,
  applyTheme,
  backendForKind,
  filterProjects,
  filterSessions,
  previewFromBlocks,
  relativeTimeLabel,
  sameBackend,
  sessionTitleFor,
  sortSessions,
  type DeskBridge,
  type DeskCommand,
  type DeskCommandResult,
  type DeskProbe,
  type DeskStartInput,
  type DeskStartResult,
  type WorkspaceBridge,
  type WorkspaceConversation,
  type WorkspaceExportResult,
  type WorkspaceProject,
  type WorkspaceProjectResult,
  type WorkspaceReview,
  type WorkspaceSession,
  type WorkspaceSettings,
  type WorkspaceEngineSettings,
  type WorkspaceSnapshot,
  type WorkspaceWorktree
} from '@modules/session'
import { emptyTranscript, hydrateTranscript, type TranscriptBlock } from '@modules/transcript'

const ROOT = '/Users/max/Projects/alpha'
const GIT_ROOT = '/Users/max/Projects/beta'

const controllers: WorkspaceController[] = []
afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose()
})

class FakeWorkspace implements WorkspaceBridge {
  store: WorkspaceSnapshot
  conversations = new Map<string, WorkspaceConversation>()
  calls: string[] = []
  pickResult: string | null = ROOT
  exportError: string | null = null
  mergeError: string | null = null
  discardError: string | null = null
  worktreeError: string | null = null
  review: WorkspaceReview = { ok: true, branch: 'vibecode2/s-1', base: 'main', head: 'abc1234', files: [], additions: 0, deletions: 0, diff: '' }
  failWrites = false
  private projectSeq = 0

  constructor(initial: Partial<WorkspaceSnapshot> = {}) {
    this.store = {
      ok: true,
      storePath: '/tmp/vc2-store',
      projects: [],
      sessions: [],
      modes: {},
      settings: { backend: { kind: 'ollama' }, theme: 'system', fontScale: 'default', modelContext: {}, sandbox: true, allowCloudProviders: false },
      permissionRules: {},
      blocked: [],
      engineSettings: {},
      ...initial
    }
  }

  private putRecord(record: WorkspaceSession): void {
    const exists = this.store.sessions.some((session) => session.id === record.id)
    this.store.sessions = exists
      ? this.store.sessions.map((session) => (session.id === record.id ? record : session))
      : [...this.store.sessions, record]
  }

  async load(): Promise<WorkspaceSnapshot> {
    this.calls.push('load')
    return {
      ...this.store,
      projects: [...this.store.projects],
      sessions: [...this.store.sessions],
      modes: { ...this.store.modes },
      settings: { ...this.store.settings }
    }
  }
  async pickFolder(): Promise<string | null> {
    this.calls.push('pickFolder')
    return this.pickResult
  }
  async addProject(root: string): Promise<WorkspaceProjectResult> {
    this.calls.push(`addProject ${root}`)
    const git = root.startsWith(GIT_ROOT)
    const project: WorkspaceProject = {
      id: `p-${++this.projectSeq}`,
      name: root.split('/').pop() || root,
      root,
      gitRoot: git ? root : null,
      branch: git ? 'main' : null,
      isolateByDefault: git,
      createdAt: Date.now(),
      lastOpenedAt: Date.now()
    }
    const existing = this.store.projects.find((entry) => entry.root === root)
    if (existing) {
      const updated = { ...existing, ...project, id: existing.id, createdAt: existing.createdAt }
      this.store.projects = this.store.projects.map((entry) => (entry.id === existing.id ? updated : entry))
      return { ok: true, project: updated }
    }
    this.store.projects = [...this.store.projects, project]
    return { ok: true, project }
  }
  async updateProject(id: string, patch: { isolateByDefault?: boolean }): Promise<WorkspaceProjectResult> {
    this.calls.push(`updateProject ${id}`)
    const existing = this.store.projects.find((entry) => entry.id === id)
    if (!existing) return { ok: false, error: 'No such project.' }
    if (patch.isolateByDefault === true && !existing.gitRoot) return { ok: false, error: 'Worktree isolation needs a git project.' }
    const updated = { ...existing, ...patch }
    this.store.projects = this.store.projects.map((entry) => (entry.id === id ? updated : entry))
    return { ok: true, project: updated }
  }
  async removeProject(id: string): Promise<boolean> {
    this.calls.push(`removeProject ${id}`)
    this.store.projects = this.store.projects.filter((entry) => entry.id !== id)
    return true
  }
  async moveSession(sessionId: string, projectId: string): Promise<{ ok: boolean; session?: WorkspaceSession; error?: string }> {
    this.calls.push(`moveSession ${sessionId} ${projectId}`)
    const record = this.store.sessions.find((entry) => entry.id === sessionId)
    if (!record) return { ok: false, error: 'No such chat.' }
    const target = projectId === 'unbound'
      ? { id: 'unbound', root: `/tmp/vc2-store/scratch/${sessionId}` }
      : this.store.projects.find((entry) => entry.id === projectId)
    if (!target) return { ok: false, error: 'No such project.' }
    const next: WorkspaceSession = {
      ...record,
      projectId,
      projectRoot: target.root,
      workdir: target.root,
      worktree: null,
      updatedAt: Date.now()
    }
    this.putRecord(next)
    return { ok: true, session: next }
  }
  async putSession(record: WorkspaceSession, conversation?: WorkspaceConversation): Promise<boolean> {
    this.calls.push(`putSession ${record.id}`)
    if (this.failWrites) return false
    if (conversation) this.conversations.set(conversation.id, conversation)
    this.putRecord(record)
    return true
  }
  async deleteSession(id: string): Promise<boolean> {
    this.calls.push(`deleteSession ${id}`)
    this.store.sessions = this.store.sessions.filter((session) => session.id !== id)
    this.conversations.delete(id)
    return true
  }
  async getConversation(id: string): Promise<WorkspaceConversation | null> {
    return this.conversations.get(id) ?? null
  }
  async copyConversation(fromId: string, toId: string): Promise<boolean> {
    this.calls.push(`copyConversation ${fromId} ${toId}`)
    const source = this.conversations.get(fromId)
    if (!source || fromId === toId) return false
    this.conversations.set(toId, { ...source, id: toId, savedAt: Date.now() })
    return true
  }
  async exportSession(id: string, path?: string): Promise<WorkspaceExportResult> {
    this.calls.push(`exportSession ${id}`)
    return this.exportError ? { ok: false, error: this.exportError } : { ok: true, path: path ?? `/tmp/${id}.md` }
  }
  async setModes(projectRoot: string, serialized: string): Promise<boolean> {
    this.calls.push(`setModes ${projectRoot}`)
    if (this.failWrites) return false
    this.store.modes = { ...this.store.modes, [projectRoot]: serialized }
    return true
  }
  async putSettings(settings: WorkspaceSettings): Promise<boolean> {
    this.calls.push('putSettings')
    if (this.failWrites) return false
    this.store.settings = settings
    return true
  }
  async createWorktree(projectId: string, sessionId: string): Promise<{ ok: boolean; worktree?: WorkspaceWorktree; error?: string }> {
    this.calls.push(`createWorktree ${projectId} ${sessionId}`)
    if (this.worktreeError) return { ok: false, error: this.worktreeError }
    return {
      ok: true,
      worktree: { path: `/tmp/vc2-store/worktrees/${projectId}/${sessionId}`, branch: `vibecode2/${sessionId}`, base: 'main', createdAt: 1 }
    }
  }
  async reviewWorktree(sessionId: string): Promise<WorkspaceReview> {
    this.calls.push(`reviewWorktree ${sessionId}`)
    return this.review
  }
  async mergeWorktree(sessionId: string, message?: string): Promise<{ ok: boolean; error?: string; detail?: string }> {
    this.calls.push(`mergeWorktree ${sessionId} ${message ?? ''}`)
    return this.mergeError ? { ok: false, error: this.mergeError } : { ok: true, detail: 'Merged.' }
  }
  async discardWorktree(sessionId: string): Promise<{ ok: boolean; error?: string; detail?: string }> {
    this.calls.push(`discardWorktree ${sessionId}`)
    return this.discardError ? { ok: false, error: this.discardError } : { ok: true, detail: 'Discarded.' }
  }
  async setPermissionRules(projectRoot: string, rules: WorkspaceSnapshot['permissionRules'][string]): Promise<boolean> {
    this.calls.push(`setPermissionRules ${projectRoot}`)
    if (rules.length === 0) delete this.store.permissionRules[projectRoot]
    else this.store.permissionRules[projectRoot] = rules
    return true
  }
  async recordBlocked(entry: WorkspaceSnapshot['blocked'][number]): Promise<boolean> {
    this.calls.push('recordBlocked')
    this.store.blocked = [entry, ...this.store.blocked.filter((existing) => existing.id !== entry.id)].slice(0, 200)
    return true
  }
  async clearBlocked(): Promise<boolean> {
    this.calls.push('clearBlocked')
    this.store.blocked = []
    return true
  }
  async setEngineSettings(projectRoot: string, settings: WorkspaceEngineSettings): Promise<boolean> {
    this.calls.push(`setEngineSettings ${projectRoot}`)
    this.store.engineSettings[projectRoot] = settings
    return true
  }
}

function makeController(bridge: FakeWorkspace): WorkspaceController {
  let clock = 10_000
  let seq = 0
  const controller = new WorkspaceController({
    bridge,
    now: () => (clock += 100),
    sessionId: () => `s-${++seq}`,
    flushDelayMs: 60_000
  })
  controllers.push(controller)
  return controller
}

function textBlocks(text: string, reply: string): TranscriptBlock[] {
  return [
    { id: 't1-u1', kind: 'user', turnId: 't1', content: text },
    { id: 't1-a1', kind: 'assistant', turnId: 't1', content: reply, streaming: false },
    { id: 't1-f1', kind: 'footer', turnId: 't1', reason: 'done', durationMs: 900, promptTokens: 10, completionTokens: 5, tokPerSecond: 5.5 }
  ] as unknown as TranscriptBlock[]
}

describe('workspace helpers', () => {
  it('sorts chats newest-first and titles them from the first message', () => {
    const sessions = [
      { id: 'a', updatedAt: 1, createdAt: 1 },
      { id: 'b', updatedAt: 5, createdAt: 2 },
      { id: 'c', updatedAt: 5, createdAt: 3 }
    ] as WorkspaceSession[]
    expect(sortSessions(sessions).map((session) => session.id)).toEqual(['c', 'b', 'a'])
    expect(sessionTitleFor('  Fix   the bug  ')).toBe('Fix the bug')
    const long = sessionTitleFor('x'.repeat(80))
    expect(long.endsWith('…')).toBe(true)
    expect(long.length).toBeLessThanOrEqual(48)
  })

  it('filters chats and projects by search text and labels recency', () => {
    const sessions = [
      { id: 'a', title: 'Refactor parser', preview: 'tidy', projectRoot: '/p/alpha', worktree: null },
      { id: 'b', title: 'Docs', preview: 'README', projectRoot: '/p/beta', worktree: { branch: 'vibecode2/docs' } }
    ] as unknown as WorkspaceSession[]
    expect(filterSessions(sessions, 'parser').map((session) => session.id)).toEqual(['a'])
    expect(filterSessions(sessions, 'vibecode2').map((session) => session.id)).toEqual(['b'])
    expect(filterSessions(sessions, '  ')).toHaveLength(2)
    const projects = [
      { id: 'p1', name: 'alpha', root: '/p/alpha' },
      { id: 'p2', name: 'beta', root: '/p/beta' }
    ] as WorkspaceProject[]
    expect(filterProjects(projects, 'bet').map((project) => project.id)).toEqual(['p2'])
    expect(relativeTimeLabel(1_000, 1_000)).toBe('just now')
    expect(relativeTimeLabel(1_000, 1_000 + 5 * 60_000)).toMatch(/^\dm ago$/)
    expect(relativeTimeLabel(1_000, 1_000 + 2 * 3_600_000)).toMatch(/^\dh ago$/)
  })

  it('maps a backend kind to its local base URL and keeps custom URLs', () => {
    const custom: BackendConfig = { kind: 'custom', baseURL: 'http://127.0.0.1:9999/v1' }
    expect(backendForKind('custom', custom)).toEqual(custom)
    expect(backendForKind('custom', { kind: 'ollama' })).toEqual({ kind: 'custom', baseURL: 'http://127.0.0.1:1234/v1' })
    expect(backendForKind('lmStudio', { kind: 'ollama' })).toEqual({ kind: 'lmStudio', baseURL: 'http://127.0.0.1:1234/v1' })
    expect(sameBackend({ kind: 'ollama' }, { kind: 'ollama', baseURL: undefined })).toBe(true)
    expect(sameBackend({ kind: 'ollama' }, { kind: 'ollama', baseURL: 'http://127.0.0.1:11434/v1' })).toBe(false)
  })

  it('takes the recents preview from the last user message', () => {
    const blocks = textBlocks('First ask', 'first answer')
    expect(previewFromBlocks(blocks, 'fallback')).toBe('First ask')
    expect(previewFromBlocks([blocks[1]!], 'fallback')).toBe('fallback')
  })
})

describe('WorkspaceController', () => {
  it('loads the stored workspace and restores the newest chat active', async () => {
    const bridge = new FakeWorkspace({
      projects: [
        { id: 'p-1', name: 'alpha', root: ROOT, gitRoot: null, branch: null, isolateByDefault: false, createdAt: 1, lastOpenedAt: 1 }
      ],
      sessions: [
        { id: 's-old', title: 'Old', projectId: 'p-1', projectRoot: ROOT, workdir: ROOT, worktree: null, backend: { kind: 'ollama' }, modelId: null, modes: DEFAULT_MODES, createdAt: 1, updatedAt: 1, preview: '', turns: 0 },
        { id: 's-new', title: 'New', projectId: 'p-1', projectRoot: ROOT, workdir: ROOT, worktree: null, backend: { kind: 'ollama' }, modelId: null, modes: DEFAULT_MODES, createdAt: 2, updatedAt: 9, preview: '', turns: 0 }
      ],
      modes: { [ROOT]: serializeModes({ think: 'high', verbose: 'verbose', focus: true, permission: 'plan' }) },
      settings: { backend: { kind: 'lmStudio', baseURL: 'http://127.0.0.1:1234/v1' }, theme: 'system', fontScale: 'default', modelContext: {}, sandbox: true, allowCloudProviders: false }
    })
    const controller = makeController(bridge)
    await controller.load()
    const state = controller.getSnapshot()
    expect(state.loaded).toBe(true)
    expect(state.persistent).toBe(true)
    expect(state.activeSessionId).toBe('s-new')
    expect(state.activeProjectId).toBe('p-1')
    expect(state.sessions.map((session) => session.id)).toEqual(['s-new', 's-old'])
    // Per-project modes are seeded into the desk's mode storage.
    const modes = parseModes(controller.modeStorage().getItem(modesStorageKey(ROOT)))
    expect(modes).toEqual({ think: 'high', verbose: 'verbose', focus: true, permission: 'plan' })
  })

  it('degrades cleanly when no bridge exists', async () => {
    const controller = new WorkspaceController({ bridge: null })
    await controller.load()
    expect(controller.getSnapshot().loaded).toBe(true)
    expect(controller.getSnapshot().persistent).toBe(false)
    expect(controller.getSnapshot().error).toContain('unavailable')
    expect((await controller.addProject(ROOT)).ok).toBe(false)
  })

  it('binds folders through the picker and defaults isolation for git projects', async () => {
    const bridge = new FakeWorkspace()
    const controller = makeController(bridge)
    bridge.pickResult = null
    expect(await controller.addProject()).toEqual({ ok: false, error: 'cancelled' })
    bridge.pickResult = GIT_ROOT
    const added = await controller.addProject()
    expect(added.ok).toBe(true)
    expect(added.project?.isolateByDefault).toBe(true)
    expect(controller.getSnapshot().activeProjectId).toBe(added.project?.id)
    expect(await controller.setProjectIsolation(added.project!.id, false)).toBe(true)
    expect(controller.getSnapshot().projects[0]?.isolateByDefault).toBe(false)

    bridge.pickResult = ROOT
    const plain = await controller.addProject()
    expect(plain.project?.gitRoot).toBeNull()
    expect(await controller.setProjectIsolation(plain.project!.id, true)).toBe(false)
    await controller.removeProject(plain.project!.id)
    expect(controller.getSnapshot().projects).toHaveLength(1)
  })

  it('creates a chat on the active project with a worktree when isolation is on', async () => {
    const bridge = new FakeWorkspace()
    const controller = makeController(bridge)
    await controller.load()
    const unbound = await controller.createSession()
    expect(unbound.ok).toBe(true)
    const unboundId = unbound.session!.id
    expect(unbound.session).toMatchObject({
      projectId: 'unbound',
      projectRoot: `/tmp/vc2-store/scratch/${unboundId}`,
      workdir: `/tmp/vc2-store/scratch/${unboundId}`,
      worktree: null
    })
    expect(controller.getSnapshot().activeProjectId).toBe('unbound')
    const secondUnbound = await controller.createSession()
    expect(secondUnbound.session!.projectRoot).toBe(`/tmp/vc2-store/scratch/${secondUnbound.session!.id}`)
    expect(secondUnbound.session!.projectRoot).not.toBe(unbound.session!.projectRoot)
    const unboundFork = await controller.forkSession(unboundId)
    expect(unboundFork.session?.projectRoot).toBe(`/tmp/vc2-store/scratch/${unboundFork.session!.id}`)
    expect(unboundFork.session?.workdir).toBe(unboundFork.session?.projectRoot)
    const unboundDup = await controller.duplicateSession(unboundId)
    expect(unboundDup.session?.projectRoot).toBe(`/tmp/vc2-store/scratch/${unboundDup.session!.id}`)
    await controller.deleteSession(unboundFork.session!.id)
    await controller.deleteSession(unboundDup.session!.id)
    await controller.deleteSession(secondUnbound.session!.id)
    const project = (await controller.addProject(GIT_ROOT)).project!
    const created = await controller.createSession()
    expect(created.ok).toBe(true)
    const session = created.session!
    expect(session.projectId).toBe(project.id)
    expect(session.worktree?.branch).toBe(`vibecode2/${session.id}`)
    expect(session.workdir).toBe(`/tmp/vc2-store/worktrees/p-1/${session.id}`)
    expect(session.title).toBe('New chat')
    expect(session.backend).toEqual({ kind: 'ollama' })
    expect(bridge.calls).toContain(`createWorktree p-1 ${session.id}`)
    expect(bridge.store.sessions).toHaveLength(2)

    await controller.setProjectIsolation(project.id, false)
    const plain = await controller.createSession()
    expect(plain.session?.worktree).toBeNull()
    expect(plain.session?.workdir).toBe(GIT_ROOT)

    bridge.worktreeError = 'git is unhappy'
    await controller.setProjectIsolation(project.id, true)
    const fallback = await controller.createSession()
    expect(fallback.ok).toBe(true)
    expect(fallback.session?.worktree).toBeNull()
    expect(fallback.notice).toContain('git is unhappy')
  })

  it('titles an untitled chat from its first message and flushes the checkpoint', async () => {
    const bridge = new FakeWorkspace()
    const controller = makeController(bridge)
    await controller.addProject(ROOT)
    const created = await controller.createSession()
    const id = created.session!.id

    await controller.noteFirstMessage(id, '  Fix   the parser bug in alpha  ')
    expect(controller.getSnapshot().sessions[0]?.title).toBe('Fix the parser bug in alpha')
    await controller.noteFirstMessage(id, 'Another message')
    expect(controller.getSnapshot().sessions[0]?.title).toBe('Fix the parser bug in alpha')

    const blocks = textBlocks('Fix the parser bug', 'Fixed it.')
    controller.noteDeskState(id, {
      transcript: { ...emptyTranscript(), blocks },
      modes: { think: 'high', verbose: 'verbose', focus: false, permission: 'ask' },
      backend: { kind: 'ollama' },
      activeModelId: 'qwen3-8b',
      status: 'ready'
    })
    await controller.flush()
    const saved = bridge.store.sessions.find((session) => session.id === id)!
    expect(saved.turns).toBe(1)
    expect(saved.preview).toBe('Fix the parser bug')
    expect(saved.modelId).toBe('qwen3-8b')
    expect(saved.modes.think).toBe('high')
    expect(bridge.conversations.get(id)?.blocks).toHaveLength(3)
    expect((await controller.getConversation(id))?.blocks).toHaveLength(3)
    expect(bridge.calls.some((call) => call.startsWith('putSession'))).toBe(true)
  })

  it('carries the last chosen model into new chats on the same backend', async () => {
    const bridge = new FakeWorkspace()
    const controller = makeController(bridge)
    await controller.addProject(ROOT)
    const first = (await controller.createSession()).session!
    controller.noteDeskState(first.id, {
      transcript: { ...emptyTranscript(), blocks: textBlocks('hi', 'hello') },
      modes: DEFAULT_MODES,
      backend: { kind: 'ollama' },
      activeModelId: 'qwen3-8b',
      status: 'ready'
    })
    await controller.flush()
    const next = (await controller.createSession()).session!
    expect(next.modelId).toBe('qwen3-8b')
    const explicit = (await controller.createSession({ modelId: 'other-model' })).session!
    expect(explicit.modelId).toBe('other-model')
  })

  it('writes the checkpoint immediately when a turn stops running', async () => {
    const bridge = new FakeWorkspace()
    const controller = makeController(bridge)
    await controller.addProject(ROOT)
    const id = (await controller.createSession()).session!.id
    const running = { ...emptyTranscript(), running: true, blocks: textBlocks('Hello', 'Hi there') }
    controller.noteDeskState(id, {
      transcript: running,
      modes: DEFAULT_MODES,
      backend: { kind: 'ollama' },
      activeModelId: 'qwen3-8b',
      status: 'ready'
    })
    expect(bridge.store.sessions[0]?.turns).toBe(0)
    controller.noteDeskState(id, {
      transcript: { ...running, running: false },
      modes: DEFAULT_MODES,
      backend: { kind: 'ollama' },
      activeModelId: 'qwen3-8b',
      status: 'ready'
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(bridge.store.sessions[0]?.turns).toBe(1)
    expect(bridge.conversations.get(id)?.blocks).toHaveLength(3)
  })

  it('renames, duplicates and deletes chats', async () => {
    const bridge = new FakeWorkspace()
    const controller = makeController(bridge)
    await controller.addProject(ROOT)
    const id = (await controller.createSession()).session!.id
    await controller.noteFirstMessage(id, 'Hello')
    expect(await controller.renameSession(id, '  Better title  ')).toBe(true)
    expect(await controller.renameSession(id, '   ')).toBe(false)
    expect(controller.getSnapshot().sessions[0]?.title).toBe('Better title')

    controller.noteDeskState(id, {
      transcript: { ...emptyTranscript(), blocks: textBlocks('Hello', 'Hi') },
      modes: DEFAULT_MODES,
      backend: { kind: 'ollama' },
      activeModelId: null,
      status: 'ready'
    })
    const copy = await controller.duplicateSession(id)
    expect(copy.ok).toBe(true)
    expect(copy.session?.title).toBe('Better title copy')
    expect(copy.session?.worktree).toBeNull()
    expect(controller.getSnapshot().activeSessionId).toBe(copy.session?.id)
    expect(bridge.conversations.get(copy.session!.id)?.blocks).toHaveLength(3)

    expect(await controller.deleteSession(copy.session!.id)).toBe(true)
    expect(controller.getSnapshot().sessions.map((session) => session.id)).toEqual([id])
    expect(controller.getSnapshot().activeSessionId).toBe(id)
    expect(bridge.conversations.has(copy.session!.id)).toBe(false)
  })

  it('pins chats above recents and forks a whole chat from the sidebar', async () => {
    const bridge = new FakeWorkspace()
    const controller = makeController(bridge)
    await controller.addProject(ROOT)
    const first = (await controller.createSession({ title: 'First' })).session!
    controller.noteDeskState(first.id, {
      transcript: { ...emptyTranscript(), blocks: textBlocks('Hello', 'Hi') },
      modes: DEFAULT_MODES,
      backend: { kind: 'ollama' },
      activeModelId: null,
      status: 'ready'
    })
    await Promise.resolve()
    const second = (await controller.createSession({ title: 'Second' })).session!
    expect(controller.getSnapshot().sessions.map((session) => session.title)).toEqual(['Second', 'First'])
    expect(await controller.setSessionPinned(first.id, true)).toBe(true)
    expect(bridge.store.sessions.find((session) => session.id === first.id)?.pinned).toBe(true)
    expect(controller.getSnapshot().sessions.map((session) => session.id)).toEqual([first.id, second.id])
    const forked = await controller.forkSession(first.id)
    expect(forked.ok).toBe(true)
    expect(forked.session?.title).toBe('First (fork)')
    expect(forked.session?.pinned).toBe(false)
    expect(controller.getSnapshot().activeSessionId).toBe(forked.session?.id)
    expect(bridge.conversations.get(forked.session!.id)?.blocks).toHaveLength(3)
    expect(await controller.setSessionPinned(first.id, false)).toBe(true)
    expect(controller.getSnapshot().sessions[0]?.id).toBe(forked.session?.id)
  })

  it('batch-pins and batch-deletes chats for sidebar multi-select', async () => {
    const bridge = new FakeWorkspace()
    const controller = makeController(bridge)
    await controller.addProject(GIT_ROOT)
    const project = controller.getSnapshot().projects[0]!
    await controller.setProjectIsolation(project.id, false)
    const a = (await controller.createSession({ title: 'A' })).session!
    const b = (await controller.createSession({ title: 'B' })).session!
    const c = (await controller.createSession({ title: 'C' })).session!

    expect(await controller.setSessionsPinned([a.id, b.id], true)).toBe(true)
    expect(await controller.setSessionsPinned([], true)).toBe(false)
    expect(controller.getSnapshot().sessions.slice(0, 2).map((session) => session.pinned)).toEqual([true, true])
    expect(bridge.store.sessions.filter((session) => session.pinned).map((session) => session.id).sort()).toEqual([a.id, b.id].sort())

    // A worktree chat whose checkout refuses to go stays in the list; the rest still delete.
    await controller.setProjectIsolation(project.id, true)
    const isolated = (await controller.createSession({ title: 'D' })).session!
    expect(isolated.worktree).not.toBeNull()
    bridge.discardError = 'git is stuck'
    expect(await controller.deleteSessions([a.id, isolated.id])).toEqual({ deleted: [a.id], failed: [isolated.id] })
    expect(controller.getSnapshot().sessions.map((session) => session.id)).toContain(isolated.id)
    expect(controller.getSnapshot().sessions.some((session) => session.id === a.id)).toBe(false)

    bridge.discardError = null
    expect(await controller.deleteSessions([isolated.id, b.id, c.id])).toEqual({
      deleted: [isolated.id, b.id, c.id],
      failed: []
    })
    expect(controller.getSnapshot().sessions).toEqual([])
    expect(controller.getSnapshot().activeSessionId).toBeNull()
  })

  it('isolates, reviews, merges and discards worktrees; refuses to orphan one on delete', async () => {
    const bridge = new FakeWorkspace()
    const controller = makeController(bridge)
    await controller.addProject(GIT_ROOT)
    const project = controller.getSnapshot().projects[0]!
    await controller.setProjectIsolation(project.id, false)
    const id = (await controller.createSession()).session!.id
    expect(controller.getSnapshot().sessions[0]?.worktree).toBeNull()

    const isolated = await controller.isolateSession(id)
    expect(isolated.ok).toBe(true)
    expect(isolated.session?.worktree?.branch).toBe(`vibecode2/${id}`)
    expect(controller.getSnapshot().sessions[0]?.workdir).toBe(`/tmp/vc2-store/worktrees/${project.id}/${id}`)
    // Already isolated → no second worktree.
    const callsBefore = bridge.calls.length
    await controller.isolateSession(id)
    expect(bridge.calls.slice(callsBefore).some((call) => call.startsWith('createWorktree'))).toBe(false)

    const review = await controller.reviewWorktree(id)
    expect(review.ok).toBe(true)

    bridge.mergeError = 'Merge stopped — conflict'
    expect(await controller.mergeWorktree(id)).toEqual({ ok: false, error: 'Merge stopped — conflict' })
    expect(controller.getSnapshot().sessions[0]?.worktree).not.toBeNull()

    bridge.mergeError = null
    expect((await controller.mergeWorktree(id)).ok).toBe(true)
    expect(controller.getSnapshot().sessions[0]?.worktree).toBeNull()
    expect(controller.getSnapshot().sessions[0]?.workdir).toBe(GIT_ROOT)

    // Discard path + a failed discard blocks deleting the chat.
    await controller.setProjectIsolation(project.id, true)
    const second = (await controller.createSession()).session!
    expect(second.worktree).not.toBeNull()
    bridge.discardError = 'git is stuck'
    expect(await controller.deleteSession(second.id)).toBe(false)
    expect(controller.getSnapshot().sessions.some((session) => session.id === second.id)).toBe(true)
    bridge.discardError = null
    expect((await controller.discardWorktree(second.id)).ok).toBe(true)
    expect(controller.getSnapshot().sessions.find((session) => session.id === second.id)?.worktree).toBeNull()
  })

  it('persists per-project modes through setModes and settings through putSettings', async () => {
    const bridge = new FakeWorkspace()
    const controller = makeController(bridge)
    await controller.addProject(ROOT)
    await controller.load()
    const storage = controller.modeStorage()
    const raw = serializeModes({ think: 'max', verbose: 'quiet', focus: true, permission: 'plan' })
    storage.setItem(modesStorageKey(ROOT), raw)
    expect(bridge.store.modes[ROOT]).toBe(raw)
    expect(controller.getSnapshot().modes[ROOT]).toBe(raw)

    await controller.setDefaultBackend('lmStudio')
    await controller.setDefaultBackend('lmStudio')
    expect(bridge.store.settings.backend).toEqual({ kind: 'lmStudio', baseURL: 'http://127.0.0.1:1234/v1' })
    expect(bridge.calls.filter((call) => call === 'putSettings')).toHaveLength(1)

    // Cloud opt-in switches from a local provider and back to the local provider cleanly.
    await controller.setDefaultBackend('unslothStudio')
    expect(bridge.store.settings.backend).toEqual({ kind: 'unslothStudio', baseURL: 'http://127.0.0.1:8888/v1' })
    await controller.setAllowCloudProviders(true)
    await controller.setDefaultBackend('openrouter')
    expect(bridge.store.settings.backend.kind).toBe('openrouter')
    await controller.setDefaultBackend('unslothStudio')
    expect(bridge.store.settings.backend).toEqual({ kind: 'unslothStudio', baseURL: 'http://127.0.0.1:8888/v1' })
    // Turning cloud access off while a cloud provider is selected returns to the last local one.
    await controller.setDefaultBackend('openrouter')
    await controller.setAllowCloudProviders(false)
    expect(bridge.store.settings.allowCloudProviders).toBe(false)
    expect(bridge.store.settings.backend).toEqual({ kind: 'unslothStudio', baseURL: 'http://127.0.0.1:8888/v1' })
    expect(await controller.setDefaultBackend('openrouter')).toBeUndefined()
    expect(bridge.store.settings.backend.kind).toBe('unslothStudio')

    // Switching the open chat's provider updates its record and clears the old model id.
    const chat = (await controller.createSession()).session!
    bridge.store.sessions = bridge.store.sessions.map((entry) =>
      entry.id === chat.id ? { ...entry, backend: { kind: 'openrouter', baseURL: 'https://openrouter.ai/api/v1' }, modelId: 'cloud-model' } : entry
    )
    await controller.load()
    expect(await controller.setSessionBackend(chat.id, { kind: 'unslothStudio', baseURL: 'http://127.0.0.1:8888/v1' })).toBe(true)
    expect(controller.getSnapshot().sessions.find((entry) => entry.id === chat.id)).toMatchObject({
      backend: { kind: 'unslothStudio', baseURL: 'http://127.0.0.1:8888/v1' },
      modelId: null
    })

    // Sandbox can be disabled and re-enabled (persisted, effective for new sessions).
    await controller.setSandbox(false)
    expect(bridge.store.settings.sandbox).toBe(false)
    expect(controller.getSnapshot().settings.sandbox).toBe(false)
    await controller.setSandbox(true)
    expect(bridge.store.settings.sandbox).toBe(true)

    // Model context + compatibility overrides persist per model id and clear cleanly.
    await controller.setModelContext('qwen3-8b', 65_536)
    expect(bridge.store.settings.modelContext['qwen3-8b']).toBe(65_536)
    await controller.setModelCompatibility('qwen3-8b', {
      maxTokensField: 'max_completion_tokens',
      reasoningField: 'reasoning_content',
      requireReasoning: true,
      supportsPromptCacheKey: true
    })
    expect(bridge.store.settings.modelCompatibility?.['qwen3-8b']).toEqual({
      maxTokensField: 'max_completion_tokens',
      reasoningField: 'reasoning_content',
      requireReasoning: true,
      supportsPromptCacheKey: true
    })
    await controller.setModelCompatibility('qwen3-8b', null)
    expect(bridge.store.settings.modelCompatibility?.['qwen3-8b']).toBeUndefined()
    await controller.setModelContext('qwen3-8b', null)
    expect(bridge.store.settings.modelContext['qwen3-8b']).toBeUndefined()

    await controller.setTheme('dark')
    expect(bridge.store.settings.theme).toBe('dark')
    await controller.setTheme('system')
    expect(bridge.store.settings.theme).toBe('system')

    // Background save failures surface and clear on a later successful save.
    bridge.failWrites = true
    await controller.setTheme('dark')
    expect(controller.getSnapshot().saveError).toContain('Could not save settings')
    bridge.failWrites = false
    await controller.setTheme('system')
    expect(controller.getSnapshot().saveError).toBeNull()

    bridge.failWrites = true
    controller.noteDeskState(chat.id, {
      transcript: { ...emptyTranscript(), blocks: textBlocks('saved?', 'yes') },
      modes: DEFAULT_MODES,
      backend: { kind: 'unslothStudio' },
      activeModelId: 'qwen3-8b',
      status: 'ready'
    })
    await controller.flush()
    expect(controller.getSnapshot().saveError).toContain('Could not save this chat')
    bridge.failWrites = false
    controller.noteDeskState(chat.id, {
      transcript: { ...emptyTranscript(), blocks: textBlocks('saved again', 'yes') },
      modes: DEFAULT_MODES,
      backend: { kind: 'unslothStudio' },
      activeModelId: 'qwen3-8b',
      status: 'ready'
    })
    await controller.flush()
    expect(controller.getSnapshot().saveError).toBeNull()
  })

  it('switches a session backend and can pin the model chosen from another local provider', async () => {
    const bridge = new FakeWorkspace()
    const controller = makeController(bridge)
    await controller.addProject(ROOT)
    const id = (await controller.createSession()).session!.id
    expect(await controller.setSessionBackend(id, { kind: 'lmStudio', baseURL: 'http://127.0.0.1:1234/v1' }, 'local-model')).toBe(true)
    let record = controller.getSnapshot().sessions.find((session) => session.id === id)
    expect(record?.backend).toEqual({ kind: 'lmStudio', baseURL: 'http://127.0.0.1:1234/v1' })
    expect(record?.modelId).toBe('local-model')
    expect(await controller.setSessionBackend(id, { kind: 'lmStudio', baseURL: 'http://127.0.0.1:1234/v1' }, 'other-model')).toBe(true)
    record = controller.getSnapshot().sessions.find((session) => session.id === id)
    expect(record?.modelId).toBe('other-model')
    // Provider switches without a model keep clearing the model as before.
    expect(await controller.setSessionBackend(id, { kind: 'ollama', baseURL: 'http://127.0.0.1:11434/v1' })).toBe(true)
    record = controller.getSnapshot().sessions.find((session) => session.id === id)
    expect(record?.modelId).toBeNull()
  })

  it('exports the active chat after flushing and passes errors through', async () => {
    const bridge = new FakeWorkspace()
    const controller = makeController(bridge)
    await controller.addProject(ROOT)
    const id = (await controller.createSession()).session!.id
    controller.noteDeskState(id, {
      transcript: { ...emptyTranscript(), blocks: textBlocks('Export me', 'Done') },
      modes: DEFAULT_MODES,
      backend: { kind: 'ollama' },
      activeModelId: null,
      status: 'ready'
    })
    const result = await controller.exportSession(id)
    expect(result).toEqual({ ok: true, path: `/tmp/${id}.md` })
    expect(bridge.conversations.get(id)?.blocks).toHaveLength(3)
    bridge.exportError = 'disk full'
    expect(await controller.exportSession(id)).toEqual({ ok: false, error: 'disk full' })
  })
})

describe('applyTheme', () => {
  it('sets or clears data-theme on the document root', () => {
    const scope = globalThis as { document?: unknown }
    const original = scope.document
    const dataset: Record<string, string> = {}
    scope.document = { documentElement: { dataset } }
    try {
      applyTheme('dark')
      expect(dataset.theme).toBe('dark')
      applyTheme('system')
      expect('theme' in dataset).toBe(false)
    } finally {
      if (original === undefined) delete scope.document
      else scope.document = original
    }
  })
})

describe('hydrateTranscript + DeskController restore', () => {
  const RAW = [
    { id: 't1-u1', kind: 'user', turnId: 't1', content: 'Hello' },
    { id: 't1-a1', kind: 'assistant', turnId: 't1', content: 'Hi', streaming: true },
    { id: 't2-a1', kind: 'assistant', turnId: 't2', content: 'Again', streaming: true },
    { id: 'bad', kind: 'user' },
    null,
    'nonsense'
  ]

  it('drops malformed blocks, seals streaming blocks and continues from the last turn', () => {
    const hydrated = hydrateTranscript(RAW)
    expect(hydrated.blocks).toHaveLength(3)
    expect(hydrated.turnKey).toBe('t2')
    expect(hydrated.running).toBe(false)
    expect(hydrated.blocks.every((block) => !('streaming' in block) || block.streaming !== true)).toBe(true)
  })

  it('connects with a restored transcript and loads modes from the workspace mode storage', async () => {
    const storageData = new Map<string, string>()
    const storage = {
      getItem: (key: string) => storageData.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storageData.set(key, value)
      }
    }
    storage.setItem(modesStorageKey(ROOT), serializeModes({ think: 'high', verbose: 'verbose', focus: false, permission: 'plan' }))

    const bridge: DeskBridge = {
      probe: async (baseURL: string): Promise<DeskProbe> => ({ ok: true, baseURL, models: [{ id: 'qwen3-8b', contextLength: 32_768 }], latencyMs: 4, probedAt: 0 }),
      start: async (input: DeskStartInput): Promise<DeskStartResult> => ({ ok: true, sessionId: input.sessionId, thinkingSupported: true }),
      command: async (command: DeskCommand): Promise<DeskCommandResult> => (command.type === 'user.message' ? { ok: true, turnId: 'turn-2' } : { ok: true }),
      onEvent: () => () => undefined,
      onExit: () => () => undefined
    }
    const controller = new DeskController({ bridge, storage, sessionId: () => 'engine-1' })
    const ok = await controller.connect({ projectRoot: ROOT, modesKey: ROOT, backend: { kind: 'ollama' }, restoreBlocks: RAW })
    expect(ok).toBe(true)
    const state = controller.getSnapshot()
    expect(state.transcript.blocks).toHaveLength(3)
    expect(state.transcript.turnKey).toBe('t2')
    expect(state.modes).toEqual({ think: 'high', verbose: 'verbose', focus: false, permission: 'plan' })
    expect(state.modesKey).toBe(ROOT)
    // The resumed chat's next turn continues the turn counter.
    expect((await controller.send('Continue')).ok).toBe(true)

    // Moving into a worktree keeps the conversation on screen (preserveTranscript).
    const moved = await controller.connect({
      projectRoot: '/tmp/vc2-store/worktrees/p-1/s-1',
      modesKey: ROOT,
      backend: { kind: 'ollama' },
      preserveTranscript: true
    })
    expect(moved).toBe(true)
    expect(controller.getSnapshot().transcript.blocks).toHaveLength(3)
    expect(controller.getSnapshot().modes.think).toBe('high')
  })
})


describe('workspace session move + durable queue', () => {
  it('moves a chat to another bound project and keeps its transcript/queue', async () => {
    const bridge = new FakeWorkspace()
    const controller = makeController(bridge)
    const rootProject = (await controller.addProject(ROOT)).project!
    await controller.addProject(GIT_ROOT)
    controller.setActiveProject(rootProject.id)
    const chat = (await controller.createSession({ title: 'Move me' })).session!
    controller.noteDeskState(chat.id, {
      transcript: { ...emptyTranscript(), blocks: textBlocks('hello', 'world') },
      modes: DEFAULT_MODES,
      backend: { kind: 'ollama' },
      activeModelId: null,
      status: 'ready',
      queue: [{ id: 'q-1', text: 'queued later', createdAt: 42 }]
    })
    await controller.flush()
    expect(bridge.store.sessions.find((entry) => entry.id === chat.id)?.queued).toEqual([
      { id: 'q-1', text: 'queued later', createdAt: 42 }
    ])
    const gitProject = bridge.store.projects.find((project) => project.root === GIT_ROOT)!
    const moved = await controller.moveSession(chat.id, gitProject.id)
    expect(moved.ok).toBe(true)
    expect(moved.session).toMatchObject({ projectId: gitProject.id, projectRoot: GIT_ROOT, workdir: GIT_ROOT, worktree: null })
    expect(controller.getSnapshot().sessions.find((entry) => entry.id === chat.id)).toMatchObject({
      projectId: gitProject.id,
      projectRoot: GIT_ROOT,
      queued: [{ id: 'q-1', text: 'queued later', createdAt: 42 }]
    })
    expect(bridge.conversations.get(chat.id)?.blocks).toHaveLength(3)
  })
})


describe('assistant-first experience setting', () => {
  it('switches between assistant and developer surfaces and persists the choice', async () => {
    const bridge = new FakeWorkspace()
    const controller = makeController(bridge)
    expect(controller.getSnapshot().settings.experience).toBeUndefined()
    await controller.setExperience('developer')
    expect(controller.getSnapshot().settings.experience).toBe('developer')
    expect(bridge.store.settings.experience).toBe('developer')
    await controller.setExperience('assistant')
    expect(controller.getSnapshot().settings.experience).toBeUndefined()
    expect(bridge.store.settings.experience).toBeUndefined()
  })
})
