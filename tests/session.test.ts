// Phase 5: DeskController orchestrates probe → session.start → events → transcript +
// instrument and maps composer actions to engine commands. A fake bridge stands in for
// IPC so the store is tested deterministically; the real sidecar is exercised in
// engine-bridge.test.ts.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { BackendConfig, EngineReport, EventMessage, ServerMessage } from '@modules/protocol'
import {
  CUSTOM_BASE_URL_DEFAULT,
  DeskController,
  DeskView,
  activeModel,
  backendBaseURL,
  backendLabel,
  capabilityOf,
  enrichModels,
  modelSpec,
  parseDeskQuery,
  searchSettings,
  type DeskBridge,
  type DeskCommand,
  type DeskCommandResult,
  type DeskExitInfo,
  type DeskProbe,
  type DeskProbedModel,
  type DeskStartInput,
  type DeskStartResult
} from '@modules/session'
import { DEFAULT_MODES, type ModeStorage, type ModesState } from '@modules/modes'

const PROJECT = '/Users/max/Projects/alpha'

function event<T extends EventMessage['type']>(type: T, fields: Record<string, unknown> = {}): EventMessage {
  return { type, ...fields } as unknown as EventMessage
}

function memoryStorage(initial: Record<string, string> = {}): ModeStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    }
  }
}

const QWEN: DeskProbedModel = { id: 'qwen3-8b', contextLength: 32_768 }
const PLAIN: DeskProbedModel = { id: 'mock-model' }

class FakeBridge implements DeskBridge {
  probes: string[] = []
  starts: DeskStartInput[] = []
  commands: DeskCommand[] = []
  probeResult: (url: string) => DeskProbe = (url) => ({ ok: true, baseURL: url, models: [QWEN, PLAIN], latencyMs: 9, probedAt: 0 })
  startResult: (input: DeskStartInput) => DeskStartResult = (input) => ({ ok: true, sessionId: input.sessionId, thinkingSupported: input.model.id !== PLAIN.id })
  /** The catalog the sidecar would answer with; `capabilities.inspect` is asked once per session. */
  capabilitiesReport: EngineReport = {
    tools: [
      { name: 'read_file', enabled: true, recommended: true, group: 'core' },
      { name: 'grep_code', enabled: true, recommended: true, group: 'core' }
    ],
    hooks: [],
    skills: [],
    mcp: [],
    memory: { enabled: false, injectProjectMemory: true, consolidate: false },
    browser: { enabled: false, allowedHosts: [] },
    computerUse: { defaultAppAccess: 'allow', apps: [] },
    files: [{ kind: 'hooks', path: '/tmp/engine/.vibecoder/hooks/hooks.json', exists: false }]
  }
  commandResult: (command: DeskCommand) => DeskCommandResult = (command) =>
    command.type === 'user.message'
      ? { ok: true, turnId: 'turn-1' }
      : command.type === 'capabilities.inspect'
        ? { ok: true, report: this.capabilitiesReport }
        : { ok: true }
  private readonly eventListeners = new Set<(message: ServerMessage) => void>()
  private readonly exitListeners = new Set<(info: DeskExitInfo) => void>()

  probe(baseURL: string): Promise<DeskProbe> {
    this.probes.push(baseURL)
    return Promise.resolve(this.probeResult(baseURL))
  }

  start(input: DeskStartInput): Promise<DeskStartResult> {
    this.starts.push(input)
    return Promise.resolve(this.startResult(input))
  }

  command(command: DeskCommand): Promise<DeskCommandResult> {
    this.commands.push(command)
    return Promise.resolve(this.commandResult(command))
  }

  onEvent(listener: (message: ServerMessage) => void): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  onExit(listener: (info: DeskExitInfo) => void): () => void {
    this.exitListeners.add(listener)
    return () => this.exitListeners.delete(listener)
  }

  emit(...events: EventMessage[]): void {
    for (const message of events) for (const listener of [...this.eventListeners]) listener(message)
  }

  exit(info: DeskExitInfo): void {
    for (const listener of [...this.exitListeners]) listener(info)
  }

  ofType(type: DeskCommand['type']): DeskCommand[] {
    return this.commands.filter((command) => command.type === type)
  }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

function makeController(bridge: FakeBridge, storage: ModeStorage | null = null, clock?: () => number): DeskController {
  let counter = 0
  return new DeskController({
    bridge,
    storage,
    ...(clock ? { now: clock } : {}),
    sessionId: () => `desk-test-${(counter += 1)}`
  })
}

const CUSTOM: BackendConfig = { kind: 'custom', baseURL: 'http://127.0.0.1:1234/v1' }

describe('backend defaults and the desk route', () => {
  it('resolves the default URL per backend and labels them', () => {
    expect(backendBaseURL({ kind: 'ollama' })).toBe('http://127.0.0.1:11434/v1')
    expect(backendBaseURL({ kind: 'unslothStudio' })).toBe('http://127.0.0.1:8888/v1')
    expect(backendBaseURL({ kind: 'exo' })).toBe('http://127.0.0.1:52415/v1')
    expect(backendBaseURL({ kind: 'custom' })).toBe(CUSTOM_BASE_URL_DEFAULT)
    expect(backendBaseURL({ kind: 'custom', baseURL: 'http://127.0.0.1:9999/v1' })).toBe('http://127.0.0.1:9999/v1')
    expect(backendLabel('unslothStudio')).toBe('Unsloth Studio')
  })

  it('parses #/desk query params and requires an absolute project folder', () => {
    const params = new URLSearchParams(
      'backend=lmStudio&url=http%3A%2F%2F127.0.0.1%3A5555%2Fv1&project=%2FUsers%2Fmax%2FProjects%2Falpha&model=qwen3-8b&reset=1'
    )
    expect(parseDeskQuery(params)).toEqual({
      backend: { kind: 'lmStudio', baseURL: 'http://127.0.0.1:5555/v1' },
      projectRoot: PROJECT,
      modelId: 'qwen3-8b',
      resetModes: true
    })
    expect(parseDeskQuery(new URLSearchParams('project=relative'))).toBeNull()
    expect(parseDeskQuery(new URLSearchParams(''))).toBeNull()
    expect(parseDeskQuery(new URLSearchParams('backend=ollama&project=/p'))).toEqual({
      backend: { kind: 'ollama', baseURL: 'http://127.0.0.1:11434/v1' },
      projectRoot: '/p',
      resetModes: false
    })
    expect(parseDeskQuery(new URLSearchParams('backend=unknown&project=/p'))?.backend).toEqual({
      kind: 'custom',
      baseURL: CUSTOM_BASE_URL_DEFAULT
    })
  })
})

describe('DeskController connect', () => {
  it('probes the backend, starts the session with the composer modes, and lands ready', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    expect(await controller.connect({ projectRoot: PROJECT, backend: { kind: 'ollama' }, resetModes: true })).toBe(true)
    expect(bridge.probes).toEqual(['http://127.0.0.1:11434/v1'])
    expect(bridge.starts).toHaveLength(1)
    expect(bridge.starts[0]).toMatchObject({
      sessionId: 'desk-test-1',
      projectRoot: PROJECT,
      backend: { kind: 'ollama', baseURL: 'http://127.0.0.1:11434/v1' },
      model: { id: 'qwen3-8b', contextLength: 32_768 },
      permission: 'approve',
      effort: 'medium'
    })
    const state = controller.getSnapshot()
    expect(state.status).toBe('ready')
    expect(state.activeModelId).toBe('qwen3-8b')
    expect(state.thinkingSupported).toBe(true)
    expect(state.appliedModes).toEqual({ permission: 'approve', effort: 'medium' })
    expect(state.instrument.contextLength).toBe(32_768)
    expect(state.instrument.model).toBe('qwen3-8b')
    expect(state.connection).toEqual({ state: 'ok', latencyMs: 9 })
    expect(activeModel(state)?.thinking).not.toBeNull()
    controller.dispose()
  })

  it('prefers a loaded model when no model was chosen and the provider lists an unloaded one first', async () => {
    const bridge = new FakeBridge()
    bridge.probeResult = (url) => ({
      ok: true,
      baseURL: url,
      models: [
        { id: 'downloaded-but-not-loaded', loaded: false },
        { id: 'deepseek-loaded', loaded: true, contextLength: 1_000_000 }
      ],
      latencyMs: 5,
      probedAt: 0
    })
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    expect(controller.getSnapshot().activeModelId).toBe('deepseek-loaded')
    expect(bridge.starts[0]?.model.id).toBe('deepseek-loaded')
    controller.dispose()
  })

  it('restores the stored per-project modes and sends them to session.start', async () => {
    const stored: ModesState = { think: 'high', verbose: 'verbose', focus: true, permission: 'approve' }
    const storage = memoryStorage({ [`vibecode2.modes:${PROJECT}`]: JSON.stringify(stored) })
    const bridge = new FakeBridge()
    const controller = makeController(bridge, storage)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM })
    expect(bridge.starts[0]).toMatchObject({ permission: 'approve', effort: 'high' })
    expect(controller.getSnapshot().modes).toEqual(stored)
    expect(controller.getSnapshot().appliedModes).toEqual({ permission: 'approve', effort: 'high' })
    controller.dispose()
  })

  it('passes a per-session sandbox override into session.start and reconnects when it changes', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true, sandbox: false })
    expect(bridge.starts[0]).toMatchObject({ permission: 'approve', sandbox: false })
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, preserveTranscript: true, sandbox: true })
    expect(bridge.starts.at(-1)).toMatchObject({ sandbox: true })
    controller.dispose()
  })

  it('starts from fresh defaults with resetModes and overwrites stored choices', async () => {
    const storage = memoryStorage({ [`vibecode2.modes:${PROJECT}`]: JSON.stringify({ ...DEFAULT_MODES, permission: 'full' }) })
    const bridge = new FakeBridge()
    const controller = makeController(bridge, storage)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    expect(controller.getSnapshot().modes).toEqual(DEFAULT_MODES)
    expect(JSON.parse(storage.data.get(`vibecode2.modes:${PROJECT}`) ?? '{}')).toEqual(DEFAULT_MODES)
    controller.dispose()
  })

  it('sends no effort for an unrecognised model — the Think chip is hidden', async () => {
    const bridge = new FakeBridge()
    bridge.probeResult = (url) => ({ ok: true, baseURL: url, models: [PLAIN], latencyMs: 3, probedAt: 0 })
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, modelId: 'mock-model', resetModes: true })
    expect(bridge.starts[0]?.effort).toBeUndefined()
    expect(controller.getSnapshot().thinkingSupported).toBe(false)
    expect(capabilityOf(controller.getSnapshot())).toBeNull()
    controller.dispose()
  })

  it('honours an explicit model choice from the route', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, modelId: 'mock-model', resetModes: true })
    expect(bridge.starts[0]?.model.id).toBe('mock-model')
    expect(controller.getSnapshot().activeModelId).toBe('mock-model')
    controller.dispose()
  })

  it('surfaces an unreachable backend as status error without starting a session', async () => {
    const bridge = new FakeBridge()
    bridge.probeResult = (url) => ({ ok: false, baseURL: url, models: [], latencyMs: 0, probedAt: 0, error: 'ECONNREFUSED' })
    const controller = makeController(bridge)
    expect(await controller.connect({ projectRoot: PROJECT, backend: CUSTOM })).toBe(false)
    expect(bridge.starts).toHaveLength(0)
    expect(controller.getSnapshot().status).toBe('error')
    expect(controller.getSnapshot().error).toContain('ECONNREFUSED')
    controller.dispose()
  })

  it('surfaces a rejected session.start and still lets the route carry an explicit model', async () => {
    const bridge = new FakeBridge()
    bridge.probeResult = (url) => ({ ok: false, baseURL: url, models: [], latencyMs: 0, probedAt: 0, error: 'timed out' })
    bridge.startResult = () => ({ ok: false, code: 'unsupported_backend', message: 'no such backend' })
    const controller = makeController(bridge)
    expect(await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, modelId: 'mock-model' })).toBe(false)
    expect(bridge.starts[0]?.model.id).toBe('mock-model')
    expect(controller.getSnapshot().status).toBe('error')
    expect(controller.getSnapshot().error).toBe('no such backend')
    controller.dispose()
  })


  it('keeps a started session connected when the listing probe timed out first', async () => {
    const bridge = new FakeBridge()
    // Studio can be busy loading/generating and miss the short /v1/models window while still
    // accepting the session and streaming turns.
    bridge.probeResult = (url) => ({ ok: false, baseURL: url, models: [], latencyMs: 0, probedAt: 0, error: 'timed out' })
    const controller = makeController(bridge)
    expect(
      await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, modelId: 'mock-model', resetModes: true })
    ).toBe(true)
    const state = controller.getSnapshot()
    expect(state.status).toBe('ready')
    expect(state.connection).toEqual({ state: 'ok' })
    expect(state.activeModelId).toBe('mock-model')
    expect(state.models.map((model) => model.id)).toEqual(['mock-model'])
    expect(state.error).toBeNull()
    controller.dispose()
  })

  it('a probe timeout while a turn is streaming cannot flip a live connection to unreachable', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, modelId: 'mock-model', resetModes: true })
    await controller.send('still working')
    expect(controller.getSnapshot().instrument.phase).not.toBe('idle')
    bridge.probeResult = (url) => ({ ok: false, baseURL: url, models: [], latencyMs: 0, probedAt: 0, error: 'timed out' })
    await controller.refreshModels()
    expect(controller.getSnapshot().connection).toMatchObject({ state: 'ok' })
    controller.dispose()
  })

  it('is idempotent for the same connect while ready, and reports a missing bridge', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    const first = controller.connect({ projectRoot: PROJECT, backend: CUSTOM })
    const second = controller.connect({ projectRoot: PROJECT, backend: CUSTOM })
    expect(await first).toBe(true)
    expect(await second).toBe(true)
    expect(bridge.starts).toHaveLength(1)

    const noEngine = new DeskController({ bridge: null })
    expect(await noEngine.connect({ projectRoot: PROJECT, backend: CUSTOM })).toBe(false)
    expect(noEngine.getSnapshot().error).toContain('engine bridge is unavailable')
  })

  it('marks the desk errored when the engine exits mid-session', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM })
    bridge.exit({ code: 1, signal: null })
    expect(controller.getSnapshot().status).toBe('error')
    expect(controller.getSnapshot().error).toContain('engine stopped unexpectedly')
    controller.dispose()
  })

  it('explains an idle pool release without inventing a failed turn', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM })
    bridge.exit({ code: null, signal: null, reason: 'Idle session released' })
    expect(controller.getSnapshot()).toMatchObject({ status: 'error', error: expect.stringContaining('idle') })
    expect(controller.getSnapshot().transcript.blocks).toEqual([])
    controller.dispose()
  })
})

describe('DeskController modes', () => {
  it('Verbose and Focus change storage + state only — never an engine command', async () => {
    const storage = memoryStorage()
    const bridge = new FakeBridge()
    const controller = makeController(bridge, storage)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    const before = controller.getSnapshot().modes

    controller.updateModes({ ...before, verbose: 'verbose' })
    controller.updateModes({ ...controller.getSnapshot().modes, focus: true })
    await flush()
    // Session start asks the engine once; Verbose and Focus add nothing of their own.
    expect(bridge.ofType('capabilities.inspect')).toHaveLength(1)
    expect(bridge.commands.filter((command) => command.type !== 'capabilities.inspect')).toHaveLength(0)
    expect(controller.getSnapshot().modes).toMatchObject({ verbose: 'verbose', focus: true })
    expect(JSON.parse(storage.data.get(`vibecode2.modes:${PROJECT}`) ?? '{}')).toMatchObject({
      verbose: 'verbose',
      focus: true
    })
    controller.dispose()
  })

  it('Think and Permission send one mode.set with only the engine-level diff', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })

    controller.updateModes({ ...controller.getSnapshot().modes, think: 'high' })
    await flush()
    expect(bridge.ofType('mode.set')).toEqual([{ type: 'mode.set', effort: 'high' }])
    expect(controller.getSnapshot().appliedModes).toEqual({ permission: 'approve', effort: 'high' })

    controller.updateModes({ ...controller.getSnapshot().modes, permission: 'plan', verbose: 'quiet' })
    await flush()
    expect(bridge.ofType('mode.set')).toEqual([
      { type: 'mode.set', effort: 'high' },
      { type: 'mode.set', permission: 'plan' }
    ])
    expect(controller.getSnapshot().appliedModes).toEqual({ permission: 'plan', effort: 'high' })
    controller.dispose()
  })

  it('clamps Think per family and ignores unsupported changes for unknown models', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    // max is not encodable for qwen3 → clamps to medium, which the engine already has.
    controller.updateModes({ ...controller.getSnapshot().modes, think: 'max' })
    await flush()
    expect(bridge.ofType('mode.set')).toHaveLength(0)

    const glmBridge = new FakeBridge()
    glmBridge.probeResult = (url) => ({
      ok: true,
      baseURL: url,
      models: [{ id: 'glm-5', contextLength: 256_000 }],
      latencyMs: 1,
      probedAt: 0
    })
    const glmController = makeController(glmBridge)
    await glmController.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    expect(glmBridge.starts[0]?.effort).toBe('high') // medium clamped to GLM's default high
    glmController.updateModes({ ...glmController.getSnapshot().modes, think: 'max' })
    await flush()
    expect(glmBridge.ofType('mode.set')).toEqual([{ type: 'mode.set', effort: 'max' }])

    const plainBridge = new FakeBridge()
    plainBridge.probeResult = (url) => ({ ok: true, baseURL: url, models: [PLAIN], latencyMs: 1, probedAt: 0 })
    const plainController = makeController(plainBridge)
    await plainController.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    plainController.updateModes({ ...plainController.getSnapshot().modes, think: 'high' })
    await flush()
    expect(plainBridge.ofType('mode.set')).toHaveLength(0)
    plainController.updateModes({ ...plainController.getSnapshot().modes, permission: 'auto' })
    await flush()
    expect(plainBridge.ofType('mode.set')).toEqual([{ type: 'mode.set', permission: 'auto' }])

    controller.dispose()
    glmController.dispose()
    plainController.dispose()
  })

  it('surfaces a rejected mode.set as lastError and keeps the applied modes', async () => {
    const bridge = new FakeBridge()
    bridge.commandResult = (command) => (command.type === 'mode.set' ? { ok: false, code: 'bad_request', message: 'nope' } : { ok: true })
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    controller.updateModes({ ...controller.getSnapshot().modes, permission: 'full' })
    await flush()
    expect(controller.getSnapshot().appliedModes.permission).toBe('approve')
    expect(controller.getSnapshot().lastError).toBe('nope')
    controller.dispose()
  })
})

describe('DeskController turns', () => {
  it('send → user.message, then events drive the transcript and instrument to done', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })

    expect(await controller.send('  hello  ')).toEqual({ ok: true })
    expect(bridge.ofType('user.message')).toEqual([{ type: 'user.message', text: 'hello' }])
    expect(bridge.ofType('capabilities.inspect')).toHaveLength(1)
    expect(controller.getSnapshot().capabilities?.tools.map((tool) => tool.name)).toEqual(['read_file', 'grep_code'])
    expect(controller.getSnapshot().instrument.phase).toBe('sending')

    bridge.emit(
      event('turn.started', { turnId: 'turn-1' }),
      event('message.user', { id: 'u1', content: 'hello', timestamp: '2026-12-28T10:00:00Z' }),
      event('iteration.started', { iteration: 0 }),
      event('text.delta', { text: 'Hi there' }),
      event('message.assistant', { id: 'a1', content: 'Hi there', toolCalls: [], timestamp: '2026-12-28T10:00:01Z' }),
      event('usage', { promptTokens: 42, completionTokens: 7 }),
      event('turn.finished', { reason: 'stop' })
    )
    const state = controller.getSnapshot()
    expect(state.instrument.phase).toBe('done')
    expect(state.transcript.blocks.some((block) => block.kind === 'user')).toBe(true)
    expect(state.transcript.blocks.some((block) => block.kind === 'assistant')).toBe(true)
    expect(state.transcript.running).toBe(false)
    controller.dispose()
  })

  it('sends attachment cards with displayText and keeps them on queued follow-ups', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    const folder = { kind: 'folder' as const, name: 'Claude Desktop Demo', path: '/Users/max/Desktop/Claude Desktop Demo' }

    expect(
      await controller.send('inspect this\n\n--- Attached Folder ---\n@folder:Claude Desktop Demo:\nnotes.txt', {
        displayText: 'inspect this',
        attachments: [folder]
      })
    ).toEqual({ ok: true })
    expect(bridge.ofType('user.message')[0]).toEqual({
      type: 'user.message',
      text: 'inspect this\n\n--- Attached Folder ---\n@folder:Claude Desktop Demo:\nnotes.txt',
      displayText: 'inspect this',
      attachments: [folder]
    })

    // The turn is active (instrument in sending), so the next send queues with its cards.
    expect(await controller.send('queued inspect', { displayText: 'queued inspect', attachments: [folder] })).toEqual({
      ok: true,
      queued: true
    })
    expect(controller.getSnapshot().queue[0]?.attachments).toEqual([folder])

    bridge.emit(event('turn.finished', { reason: 'stop' }))
    await flush()
    expect(bridge.ofType('user.message').at(-1)).toEqual({
      type: 'user.message',
      text: 'queued inspect',
      displayText: 'queued inspect',
      attachments: [folder]
    })
    controller.dispose()
  })

  it('queues multiple follow-ups while busy, keeps ids, removes one, and drains in order', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })

    await controller.send('first')
    bridge.emit(event('turn.started', { turnId: 'turn-1' }))
    expect(await controller.send('second')).toEqual({ ok: true, queued: true })
    expect(await controller.send('third')).toEqual({ ok: true, queued: true })
    expect(await controller.send('fourth')).toEqual({ ok: true, queued: true })
    expect(controller.getSnapshot().queued).toBe('second')
    expect(controller.getSnapshot().queue.map((item) => item.text)).toEqual(['second', 'third', 'fourth'])
    expect(bridge.ofType('user.message')).toHaveLength(1)

    const thirdId = controller.getSnapshot().queue.find((item) => item.text === 'third')!.id
    controller.removeQueued(thirdId)
    expect(controller.getSnapshot().queue.map((item) => item.text)).toEqual(['second', 'fourth'])

    bridge.emit(event('turn.finished', { reason: 'stop' }))
    expect(controller.getSnapshot().queued).toBe('fourth')
    const sentTexts = (): string[] =>
      bridge.ofType('user.message').map((command) => (command.type === 'user.message' ? command.text : ''))
    expect(sentTexts()).toEqual(['first', 'second'])
    bridge.emit(event('turn.finished', { reason: 'stop' }))
    expect(sentTexts()).toEqual(['first', 'second', 'fourth'])
    expect(controller.getSnapshot().queue).toEqual([])
    expect(controller.getSnapshot().queued).toBeNull()
    expect(controller.getSnapshot().instrument.phase).toBe('sending')
    controller.dispose()
  })

  it('restores a durable queue from the session record', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({
      projectRoot: PROJECT,
      backend: CUSTOM,
      resetModes: true,
      restoreQueue: [{ id: 'q-restored', text: 'queued while away', createdAt: 123 }]
    })
    expect(controller.getSnapshot().queued).toBe('queued while away')
    expect(controller.getSnapshot().queue).toEqual([{ id: 'q-restored', text: 'queued while away', createdAt: 123 }])
    controller.dispose()
  })

  it('keeps restored file content and image cards when a queued message is refused, then sends them once', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    const item = {
      id: 'retry', createdAt: 10, text: 'Review\n\nFILE_DATA_321', displayText: 'Review',
      images: ['/fixture/image.png'], attachments: [{ kind: 'file' as const, name: 'design.md' }, { kind: 'image' as const, name: 'image.png' }]
    }
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true, restoreQueue: [item] })
    const accept = bridge.commandResult
    bridge.commandResult = () => ({ ok: false, message: 'Image missing' })
    expect(await controller.steerQueued(item.id)).toEqual({ ok: false, error: 'Image missing' })
    expect(controller.getSnapshot().queue).toEqual([item])
    bridge.commandResult = () => { throw new Error('IPC disconnected') }
    expect(await controller.steerQueued(item.id)).toMatchObject({ ok: false, error: expect.stringContaining('confirm delivery') })
    expect(controller.getSnapshot().queue).toEqual([item])
    bridge.commandResult = accept
    expect(await controller.steerQueued(item.id)).toEqual({ ok: true })
    expect(controller.getSnapshot().queue).toEqual([])
    expect(bridge.ofType('user.message')).toHaveLength(3)
    expect(bridge.ofType('user.message').at(-1)).toEqual({
      type: 'user.message', text: item.text, displayText: item.displayText, images: item.images, attachments: item.attachments
    })
    controller.dispose()
  })

  it('session.rewound removes that turn from the transcript and restores engine history', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    await controller.send('first')
    bridge.emit(
      event('turn.started', { turnId: 'turn-1' }),
      event('message.user', { id: 'u1', content: 'first', timestamp: '2026-01-01T00:00:00Z' }),
      event('message.assistant', { id: 'a1', content: 'done', toolCalls: [], timestamp: '2026-01-01T00:00:01Z' }),
      event('turn.finished', { reason: 'stop' })
    )
    expect(controller.getSnapshot().transcript.blocks.some((block) => block.turnId === 'turn-1')).toBe(true)
    bridge.emit(event('session.rewound', { turnId: 'turn-1', messages: '[{"role":"user","content":"before"}]' }))
    expect(controller.getSnapshot().transcript.blocks).toEqual([])
    expect(controller.getSnapshot().engineHistory).toBe('[{"role":"user","content":"before"}]')
    controller.dispose()
  })

  it('sends rewind=true for /undo-style checkpoint restore and omits it for file-only panel restore', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    expect(await controller.restoreCheckpoint(undefined, true)).toBe(true)
    expect(await controller.restoreCheckpoint('cp-1')).toBe(true)
    expect(bridge.ofType('checkpoint.restore')).toEqual([
      { type: 'checkpoint.restore', rewind: true },
      { type: 'checkpoint.restore', turnId: 'cp-1' }
    ])
    controller.dispose()
  })

  it('steers the active turn via user.steer instead of queueing, and sends normally when idle', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    await controller.send('first')
    bridge.emit(event('turn.started', { turnId: 'turn-1' }))
    expect(await controller.steer('change course')).toEqual({ ok: true })
    expect(bridge.ofType('user.steer')).toEqual([{ type: 'user.steer', text: 'change course' }])
    expect(controller.getSnapshot().queued).toBeNull()
    expect(controller.getSnapshot().pendingSteer).toBe('change course')
    // The pending steer clears when the engine drains it into the transcript.
    bridge.emit(event('message.user', { id: 'steer-1', content: 'change course', timestamp: '2026-01-01T00:00:00Z' }))
    expect(controller.getSnapshot().pendingSteer).toBeNull()
    // A steer still pending when the turn ends clears with the turn.
    expect(await controller.steer('second steer')).toEqual({ ok: true })
    expect(controller.getSnapshot().pendingSteer).toBe('second steer')
    bridge.emit(event('turn.finished', { reason: 'stop' }))
    expect(controller.getSnapshot().pendingSteer).toBeNull()
    // Idle steer falls back to a normal user.message and shows no pending steer.
    expect(await controller.steer('next task')).toEqual({ ok: true })
    expect(bridge.ofType('user.message').at(-1)).toEqual({ type: 'user.message', text: 'next task' })
    expect(controller.getSnapshot().pendingSteer).toBeNull()
    controller.dispose()
  })

  it('a rejected steer leaves no pending steer and surfaces the error', async () => {
    const bridge = new FakeBridge()
    bridge.commandResult = (command) =>
      command.type === 'user.steer' ? { ok: false, code: 'invalid_state', message: 'turn no longer accepting steers' } : { ok: true }
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    await controller.send('first')
    bridge.emit(event('turn.started', { turnId: 'turn-1' }))
    expect(await controller.steer('too late')).toEqual({ ok: false, error: 'turn no longer accepting steers' })
    expect(controller.getSnapshot().pendingSteer).toBeNull()
    expect(controller.getSnapshot().lastError).toBe('turn no longer accepting steers')
    controller.dispose()
  })

  it('steers by abruptly stopping the running turn, then sends the queued follow-up as a new turn', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    await controller.send('first')
    bridge.emit(event('turn.started', { turnId: 'turn-1' }))
    expect(await controller.send('change course')).toEqual({ ok: true, queued: true })
    expect(await controller.steerQueued()).toEqual({ ok: true })
    expect(bridge.ofType('cancel')).toHaveLength(1)
    expect(bridge.ofType('user.steer')).toHaveLength(0)
    expect(controller.getSnapshot().interrupting).toBe(true)
    expect(controller.getSnapshot().queued).toBe('change course')
    bridge.emit(event('turn.finished', { reason: 'cancelled' }))
    await flush()
    expect(controller.getSnapshot().interrupting).toBe(false)
    expect(controller.getSnapshot().queued).toBeNull()
    expect(bridge.ofType('user.message')).toEqual([
      { type: 'user.message', text: 'first' },
      { type: 'user.message', text: 'change course' }
    ])
    controller.dispose()
  })

  it('keeps the queue when stopping the running turn for a steer fails', async () => {
    const bridge = new FakeBridge()
    bridge.commandResult = (command) =>
      command.type === 'cancel' ? { ok: false, code: 'invalid_state', message: 'could not cancel' } : { ok: true }
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    await controller.send('first')
    bridge.emit(event('turn.started', { turnId: 'turn-1' }))
    await controller.send('change course')
    expect(await controller.steerQueued()).toEqual({ ok: false, error: 'could not cancel' })
    expect(controller.getSnapshot().queued).toBe('change course')
    expect(controller.getSnapshot().interrupting).toBe(false)
    expect(controller.getSnapshot().lastError).toBe('could not cancel')
    controller.dispose()
  })

  it('clearQueue drops the pending follow-up without sending it', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    await controller.send('first')
    bridge.emit(event('turn.started', { turnId: 'turn-1' }))
    await controller.send('second')
    controller.clearQueue()
    bridge.emit(event('turn.finished', { reason: 'stop' }))
    expect(bridge.ofType('user.message')).toHaveLength(1)
    expect(controller.getSnapshot().queued).toBeNull()
    controller.dispose()
  })

  it('stop freezes the timer at the click and the cancelled finish keeps it frozen', async () => {
    let clock = 1000
    const bridge = new FakeBridge()
    const controller = makeController(bridge, null, () => clock)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })

    await controller.send('first')
    bridge.emit(event('turn.started', { turnId: 'turn-1' }))
    clock = 1500
    await controller.stop()
    expect(bridge.ofType('cancel')).toHaveLength(1)
    expect(controller.getSnapshot().instrument.phase).toBe('interrupted')
    expect(controller.getSnapshot().instrument.turnEndedAtMs).toBe(1500)

    clock = 2600
    bridge.emit(event('turn.finished', { reason: 'cancelled' }))
    expect(controller.getSnapshot().instrument.phase).toBe('interrupted')
    expect(controller.getSnapshot().instrument.turnEndedAtMs).toBe(1500)
    controller.dispose()
  })

  it('a rejected user.message reports lastError and leaves the instrument in error', async () => {
    const bridge = new FakeBridge()
    bridge.commandResult = (command) =>
      command.type === 'user.message' ? { ok: false, code: 'turn_active', message: 'a turn is already running' } : { ok: true }
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    expect(await controller.send('hello')).toEqual({ ok: false, error: 'a turn is already running' })
    expect(controller.getSnapshot().lastError).toBe('a turn is already running')
    expect(controller.getSnapshot().instrument.phase).toBe('error')
    controller.dispose()
  })

  it('approval and question answers settle the block locally and send the decision', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    await controller.send('write a file')
    bridge.emit(
      event('turn.started', { turnId: 'turn-1' }),
      event('approval.requested', {
        id: 'req-1',
        toolName: 'run_shell',
        reason: 'run shell',
        command: 'ls',
        detail: 'ls',
        permissionRequestAlreadyEvaluated: false
      }),
      event('question.asked', { id: 'q-1', question: 'Which one?', options: ['a', 'b'] })
    )
    expect(controller.getSnapshot().instrument.phase).toBe('waiting')
    await controller.approve('req-1', 'once')
    await controller.answer('q-1', 'a')
    expect(bridge.commands.slice(-2)).toEqual([
      { type: 'approval.decision', requestId: 'req-1', decision: 'once' },
      { type: 'question.answer', requestId: 'q-1', answer: 'a' }
    ])
    const blocks = controller.getSnapshot().transcript.blocks
    const approval = blocks.find((block) => block.kind === 'approval')
    expect(approval && approval.kind === 'approval' ? approval.decision : undefined).toBe('once')
    const question = blocks.find((block) => block.kind === 'question')
    expect(question && question.kind === 'question' ? question.answer : undefined).toBe('a')
    controller.dispose()
  })

  it('acknowledges approval and patch decisions only after the settled event arrives', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    await controller.send('change it')
    bridge.emit(
      event('turn.started', { turnId: 'turn-1' }),
      event('approval.requested', { id: 'req-1', toolName: 'run_shell', reason: 'run', detail: 'ls' }),
      event('patch.requested', { id: 'pa-1', path: 'a.ts', diff: '+x', fileCount: 1 })
    )
    let approvalSettled = false
    const approval = controller.approveAndWait('req-1', 'deny').then((ok) => {
      approvalSettled = ok
      return ok
    })
    await flush()
    expect(approvalSettled).toBe(false)
    bridge.emit(event('approval.settled', { id: 'req-1', decision: 'deny' }))
    await expect(approval).resolves.toBe(true)

    let patchSettled = false
    const patch = controller.approvePatchAndWait('pa-1', 'rejectAll').then((ok) => {
      patchSettled = ok
      return ok
    })
    await flush()
    expect(patchSettled).toBe(false)
    bridge.emit(event('patch.settled', { id: 'pa-1', decision: 'rejectAll' }))
    await expect(patch).resolves.toBe(true)
    expect(bridge.commands.slice(-2)).toEqual([
      { type: 'approval.decision', requestId: 'req-1', decision: 'deny' },
      { type: 'patch.decision', requestId: 'pa-1', decision: 'rejectAll' }
    ])
    controller.dispose()
  })
})

describe('portable history', () => {
  const interrupted = '622e45de-fdf8-465b-bd45-ea30d6b19fc4'
  const chatKey = 'saved-chat'
  const restoreBlocks = [
    { kind: 'user', id: 'user-1', turnId: interrupted, content: 'Read the file.' },
    { kind: 'assistant', id: 't1-a1', turnId: interrupted, content: 'Looking…', streaming: true }
  ]

  function recoverable() {
    const bridge = Object.assign(new FakeBridge(), { chatKeyRouting: true })
    bridge.startResult = ({ sessionId }) => ({ ok: true, sessionId, resumableTurnId: interrupted })
    bridge.commandResult = () => ({ ok: true, turnId: 'new-turn' })
    return { bridge, ctrl: new DeskController({ bridge, chatKey }) }
  }

  it('resumes only on a user action, keeps the chat identity and leaves saved follow-ups for review', async () => {
    const { ctrl, bridge } = recoverable()
    const queue = [{ id: 'q', text: 'Please follow up.', createdAt: 0 }]
    await ctrl.connect({ projectRoot: PROJECT, backend: CUSTOM, restoreBlocks, restoreQueue: queue })
    expect(bridge.starts[0]).toMatchObject({ chatKey, sessionId: chatKey })
    expect(ctrl.getSnapshot().resumableTurnId).toBe(interrupted)
    expect(ctrl.getSnapshot().transcript.blocks.at(-1)).toMatchObject({ kind: 'footer', reason: 'interrupted' })
    expect(bridge.ofType('turn.resume')).toHaveLength(0)
    expect(await Promise.all([ctrl.resumeInterrupted(), ctrl.resumeInterrupted()])).toEqual([true, false])
    expect(bridge.ofType('turn.resume')).toEqual([{ type: 'turn.resume', chatKey, turnId: interrupted }])
    bridge.emit(event('turn.started', { turnId: 'new-turn' }), event('turn.finished', { reason: 'stop' }))
    expect(ctrl.getSnapshot().queue).toEqual(queue)
    expect(bridge.ofType('user.message')).toHaveLength(0)
    expect(ctrl.getSnapshot().transcript.blocks.filter(b => b.kind === 'user')).toHaveLength(1)
    await ctrl.close()
    expect(bridge.ofType('close')).toEqual([{ type: 'close', chatKey }])
  })

  it('seals a stopped tool, stream and all review controls across reconnect', async () => {
    const { ctrl, bridge } = recoverable()
    await ctrl.connect({ projectRoot: PROJECT, backend: CUSTOM })
    bridge.emit(event('turn.started', { turnId: interrupted }), event('message.user', { id: 'u', content: 'Read it.' }),
      event('text.delta', { text: 'Waiting…' }),
      event('tool.started', { id: 'r1', name: 'run_shell', label: 'Running' }),
      event('approval.requested', { id: 'a', toolName: 'run_shell', detail: 'ls', reason: 'run' }),
      event('patch.requested', { id: 'p', path: 'test.txt', diff: '+hi', fileCount: 1 }),
      event('question.asked', { id: 'q', question: 'Proceed?', options: ['Yes'] }))
    bridge.exit({ code: null, signal: 'SIGKILL' })
    expect(ctrl.getSnapshot()).toMatchObject({ status: 'error', transcript: { running: false }, instrument: { phase: 'interrupted' } })
    bridge.startResult = ({ sessionId }) => ({ ok: true, sessionId })
    await ctrl.connect({ projectRoot: PROJECT, backend: CUSTOM, preserveTranscript: true })
    expect(bridge.starts.map(s => s.sessionId)).toEqual([chatKey, chatKey])
    const blocks = ctrl.getSnapshot().transcript.blocks
    expect(blocks.find(b => b.kind === 'assistant')).toMatchObject({ streaming: false })
    expect(blocks.filter(b => 'expired' in b && b.expired)).toHaveLength(3)
    expect(blocks.find(b => b.id === 'tool-r1')).toMatchObject({ kind: 'info', message: expect.stringContaining('No result') })
    expect(await ctrl.approve('a', 'once')).toBe(false)
    expect(await ctrl.approvePatch('p', 'acceptAll')).toBe(false)
    await ctrl.answer('q', 'Yes')
    expect(await ctrl.resumeInterrupted()).toBe(false)
    expect(bridge.commands.every(c => c.type === 'capabilities.inspect')).toBe(true)
    bridge.emit(event('turn.started', { turnId: 'new' }), event('tool.started', { id: 'r1', name: 'read_file', label: 'Reading' }))
    expect(ctrl.getSnapshot().transcript.blocks.at(-1)).toMatchObject({ kind: 'tool', name: 'read_file', turnId: 'new' })
    ctrl.dispose()
  })

  it('never replays a complete or mismatched chat and withdraws recovery when its authority changes', async () => {
    for (const changes of [
      { backend: { kind: 'openai' as const } }, { sandbox: false }, { restoreBlocks: [] },
      { restoreBlocks: restoreBlocks.map(b => ({ ...b, turnId: 'other' })) },
      { restoreBlocks: [...restoreBlocks, { kind: 'footer', turnId: interrupted, id: 't1-footer', reason: 'cancelled' }] }
    ]) {
      const { ctrl, bridge } = recoverable()
      await ctrl.connect({ projectRoot: PROJECT, backend: CUSTOM, restoreBlocks, ...changes })
      expect(await ctrl.resumeInterrupted()).toBe(false)
      expect(bridge.ofType('turn.resume')).toHaveLength(0)
      ctrl.dispose()
    }
    const { ctrl } = recoverable()
    await ctrl.connect({ projectRoot: PROJECT, backend: CUSTOM, restoreBlocks })
    await ctrl.setRules([{ kind: 'deny', tool: 'run_shell' }])
    expect(await ctrl.resumeInterrupted()).toBe(false)
    ctrl.dispose()
  })

  it('keeps prior evidence visible if the checkpoint changes between launch and click', async () => {
    const { ctrl, bridge } = recoverable()
    await ctrl.connect({ projectRoot: PROJECT, backend: CUSTOM, restoreBlocks })
    bridge.commandResult = () => ({ ok: false, code: 'invalid_state' })
    expect(await ctrl.resumeInterrupted()).toBe(false)
    expect(await ctrl.resumeInterrupted()).toBe(false)
    expect(ctrl.getSnapshot().lastError).toContain('Check the chat')
    expect(bridge.ofType('turn.resume')).toHaveLength(1)
    expect(bridge.ofType('user.message')).toHaveLength(0)
    expect(ctrl.getSnapshot().transcript.blocks[0]).toMatchObject(restoreBlocks[0])
    ctrl.dispose()
  })

  it('keeps the latest history and modes through local → cloud → local without an intervening turn', async () => {
    const bridge = new FakeBridge()
    const ctrl = makeController(bridge)
    const history = JSON.stringify([{ role: 'system', content: '[Compacted: old]' },
      { role: 'assistant', toolCalls: [{ id: 'c', name: 'read_file', arguments: '{}' }] },
      { role: 'tool', toolCallID: 'c', content: 'data' }])
    await ctrl.connect({ projectRoot: PROJECT, backend: CUSTOM, history,
      modes: { permission: 'approve', focus: true, think: 'high', verbose: 'verbose' } })
    for (const backend of [{ kind: 'openai' } as const, CUSTOM]) {
      await ctrl.connect({ projectRoot: PROJECT, backend, preserveTranscript: true })
      expect(bridge.starts.at(-1)).toMatchObject({ history, permission: 'approve', effort: 'high' })
      expect(ctrl.getSnapshot().engineHistory).toBe(history)
    }
    await ctrl.connect({ projectRoot: '/tmp/new-project', backend: CUSTOM })
    expect(bridge.starts.at(-1)?.history).toBeUndefined()
    ctrl.dispose()
  })

  it('keeps live approvals and questions on the current sidecar until settlement and uses the final snapshot', async () => {
    const bridge = new FakeBridge()
    const ctrl = makeController(bridge)
    await ctrl.connect({ projectRoot: PROJECT, backend: CUSTOM, history: '[]' })
    bridge.emit(event('turn.started', { turnId: 'turn-1' }),
      event('approval.requested', { id: 'a', toolName: 'run_shell', reason: 'run', detail: 'ls' }),
      event('question.asked', { id: 'q', question: 'Which?', options: ['one'] }))
    const switched = ctrl.connect({ projectRoot: PROJECT, backend: { kind: 'openai' }, history: '[]', preserveTranscript: true })
    expect(bridge.ofType('close')).toHaveLength(0)
    const reload = makeController(new FakeBridge())
    await reload.connect({ projectRoot: PROJECT, backend: CUSTOM, history: '[]', restoreBlocks: ctrl.getSnapshot().transcript.blocks })
    expect(reload.getSnapshot().transcript.blocks.filter(b => b.kind === 'approval' || b.kind === 'question'))
      .toMatchObject([{ requestId: 'a' }, { questionId: 'q' }])
    reload.dispose()
    await ctrl.approve('a', 'once')
    await ctrl.answer('q', 'one')
    const messages = JSON.stringify([{ role: 'assistant', content: 'done' }])
    bridge.emit(event('session.history', { messages }), event('turn.finished', { reason: 'stop' }))
    expect(await switched).toBe(true)
    expect(bridge.starts[1]?.history).toBe(messages)
    const blocks = ctrl.getSnapshot().transcript.blocks
    expect(blocks.filter(b => b.kind === 'approval')).toMatchObject([{ decision: 'once' }])
    expect(blocks.filter(b => b.kind === 'question')).toMatchObject([{ answer: 'one' }])
    ctrl.dispose()
  })
})

describe('DeskController context compaction', () => {
  it('sends context.compact between turns and surfaces a rejection', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })

    expect(await controller.compactContext()).toBe(true)
    expect(bridge.ofType('context.compact')).toEqual([{ type: 'context.compact' }])
    expect(controller.getSnapshot().contextCompacting).toBe(false)

    // Focus rides along trimmed; blank focus keeps the omitted shape.
    expect(await controller.compactContext('  keep the auth refactor  ')).toBe(true)
    expect(await controller.compactContext('   ')).toBe(true)
    expect(bridge.ofType('context.compact').slice(-2)).toEqual([
      { type: 'context.compact', focus: 'keep the auth refactor' },
      { type: 'context.compact' }
    ])

    bridge.commandResult = (command) => (command.type === 'context.compact' ? { ok: false, message: 'Nothing to compact' } : { ok: true })
    expect(await controller.compactContext()).toBe(false)
    expect(controller.getSnapshot().lastError).toBe('Nothing to compact')
    expect(controller.getSnapshot().contextCompacting).toBe(false)

    // Busy turns refuse locally without reaching the engine.
    await controller.send('hello')
    bridge.emit(event('turn.started', { turnId: 'turn-1' }))
    expect(await controller.compactContext()).toBe(false)
    expect(bridge.ofType('context.compact')).toHaveLength(4)
    controller.dispose()
  })
})

describe('DeskController model picker', () => {
  it('switching model sends model.set and re-clamps Think for the new family', async () => {
    const bridge = new FakeBridge()
    bridge.probeResult = (url) => ({
      ok: true,
      baseURL: url,
      models: [{ id: 'qwen3-8b', contextLength: 32_768 }, { id: 'glm-5', contextLength: 256_000 }, PLAIN],
      latencyMs: 2,
      probedAt: 0
    })
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    // Switch qwen3-8b (effort medium) → glm-5: Think clamps to high and is pushed.
    await controller.chooseModel('glm-5')
    expect(bridge.commands.filter((command) => command.type !== 'capabilities.inspect')).toEqual([
      { type: 'model.set', model: { id: 'glm-5', contextLength: 256_000 } },
      { type: 'mode.set', effort: 'high' }
    ])
    expect(controller.getSnapshot().activeModelId).toBe('glm-5')
    expect(controller.getSnapshot().appliedModes.effort).toBe('high')
    expect(controller.getSnapshot().instrument.contextLength).toBe(256_000)
    expect(controller.getSnapshot().instrument.model).toBe('glm-5')

    // glm-5 → unknown model: no effort is pushed (Think chip disappears).
    await controller.chooseModel('mock-model')
    expect(bridge.ofType('model.set')).toHaveLength(2)
    expect(bridge.ofType('mode.set')).toHaveLength(1)
    expect(capabilityOf(controller.getSnapshot())).toBeNull()
    controller.dispose()
  })

  it('a rejected model.set reverts the active model', async () => {
    const bridge = new FakeBridge()
    bridge.commandResult = (command) => (command.type === 'model.set' ? { ok: false, message: 'model missing' } : { ok: true })
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    await controller.chooseModel('mock-model')
    expect(controller.getSnapshot().activeModelId).toBe('qwen3-8b')
    expect(controller.getSnapshot().lastError).toBe('model missing')
    controller.dispose()
  })

  it('the connection test re-probes and reports latency or the failure', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    bridge.probeResult = (url) => ({ ok: true, baseURL: url, models: [QWEN, PLAIN], latencyMs: 21, probedAt: 0 })
    await controller.refreshModels()
    expect(bridge.probes).toHaveLength(2)
    expect(controller.getSnapshot().connection).toEqual({ state: 'ok', latencyMs: 21 })

    bridge.probeResult = (url) => ({ ok: false, baseURL: url, models: [], latencyMs: 0, probedAt: 0, error: 'timed out' })
    await controller.refreshModels()
    expect(controller.getSnapshot().connection).toEqual({ state: 'error', error: 'timed out' })
    controller.dispose()
  })

  it('a re-probe that drops the active model falls back to the first listed model', async () => {
    const bridge = new FakeBridge()
    const controller = makeController(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: CUSTOM, resetModes: true })
    bridge.probeResult = (url) => ({ ok: true, baseURL: url, models: [PLAIN], latencyMs: 4, probedAt: 0 })
    await controller.refreshModels()
    await flush()
    expect(controller.getSnapshot().activeModelId).toBe('mock-model')
    expect(bridge.ofType('model.set')).toEqual([{ type: 'model.set', model: { id: 'mock-model' } }])
    controller.dispose()
  })
})

describe('DeskView (SSR)', () => {
  it('renders the desk shell without a bridge: disabled composer, mode chips, hint', () => {
    const markup = renderToStaticMarkup(
      createElement(DeskView, {
        projectRoot: PROJECT,
        backend: CUSTOM,
        bridge: null,
        storage: null
      })
    )
    expect(markup).toContain('data-testid="desk"')
    expect(markup).toContain('data-status="idle"')
    expect(markup).toContain('No session is open.')
    expect(markup).toContain('data-testid="composer"')
    expect(markup).toContain('aria-label="Verbose"')
    expect(markup).toContain('aria-label="Permission"')
    expect(markup).toContain('aria-label="Focus"')
    expect(markup).toContain('data-testid="desk-hint"')
  })
})

describe('thinking capability enrichment', () => {
  it('enriches Studio models with catalog reasoning subsets instead of hiding Think', () => {
    const enriched = enrichModels([
      {
        id: 'unsloth/Qwen4-35B-A3B-GGUF',
        contextLength: 262_144,
        supportsThinking: true,
        profile: {
          family: 'qwen',
          reasoning: { toggle: true, levels: ['off', 'low', 'high', 'max'], defaultLevel: 'high' }
        }
      }
    ])
    expect(enriched[0]?.thinking).toEqual({
      style: 'openaiReasoningEffort',
      levels: ['off', 'low', 'high', 'max'],
      defaultLevel: 'high',
      label: 'Thinking'
    })
  })

  it('clamps a stored effort to the advertised model ladder on session start', async () => {
    const bridge = new FakeBridge()
    const controller = new DeskController({
      bridge,
      storage: memoryStorage(),
      now: () => 1000
    })
    bridge.probeResult = (url) => ({
      ok: true,
      baseURL: url,
      latencyMs: 1,
      probedAt: 0,
      models: [
        {
          id: 'unsloth/Qwen4-35B-A3B-GGUF',
          contextLength: 262_144,
          supportsThinking: true,
          profile: {
            family: 'qwen',
            reasoning: { toggle: true, levels: ['off', 'low', 'high', 'max'], defaultLevel: 'high' }
          }
        }
      ]
    })
    await controller.connect({ projectRoot: PROJECT, backend: { kind: 'unslothStudio' }, modelId: 'unsloth/Qwen4-35B-A3B-GGUF' })
    expect(bridge.starts[0]?.effort).toBe('high')
    expect(bridge.starts[0]?.model.supportsThinking).toBe(true)
  })
})

describe('phase 3/4 user model overrides', () => {
  it('preserves a server limit through model selection and uses the saved value for an unknown window', () => {
    const [runtime, missing] = enrichModels([
      { id: 'runtime', contextLength: 8192, profile: { contextLength: 8192 } },
      { id: 'missing' }
    ], { modelContext: { runtime: 131_072, missing: 16_384 } })
    expect(modelSpec(runtime).contextLength).toBe(8192)
    expect(runtime.profile?.contextLength).toBe(8192)
    expect(modelSpec(missing).contextLength).toBe(16_384)
  })

  it('applies context and compatibility overrides to the session model and probe cache metadata', async () => {
    const models = enrichModels(
      [
        {
          id: 'qwen3-8b',
          contextLength: 40_960,
          contextFromCatalog: true,
          family: 'qwen',
          supportsThinking: true,
          profile: { family: 'qwen', contextLength: 40_960, maxOutputTokens: 8192 }
        }
      ],
      {
        modelContext: { 'qwen3-8b': 65_536 },
        modelCompatibility: {
          'qwen3-8b': { maxTokensField: 'max_completion_tokens', reasoningField: 'reasoning_content' }
        }
      }
    )
    expect(models[0]).toMatchObject({
      contextLength: 65_536,
      profile: {
        contextLength: 65_536,
        maxOutputTokens: 8192,
        compatibility: { maxTokensField: 'max_completion_tokens', reasoningField: 'reasoning_content' }
      }
    })
    expect(modelSpec(models[0])).toMatchObject({
      id: 'qwen3-8b',
      contextLength: 65_536,
      compatibility: { maxTokensField: 'max_completion_tokens', reasoningField: 'reasoning_content' }
    })
    expect(modelSpec({ id: 'unknown-model', thinking: null })).toEqual({ id: 'unknown-model' })
  })
})

describe('settings search', () => {
  it('finds settings by function and label, including sandbox disable and model compatibility', () => {
    expect(searchSettings('sandbox').map((hit) => hit.group)).toContain('connection')
    expect(searchSettings('disable sandbox')[0]?.label).toBe('Sandbox engine sidecar')
    expect(searchSettings('theme')[0]).toMatchObject({ group: 'appearance', label: 'Theme and text size' })
    expect(searchSettings('api key')[0]?.group).toBe('connection')
    expect(searchSettings('context compatibility')[0]?.group).toBe('models')
    expect(searchSettings('permission rules')[0]?.group).toBe('permissions')
    expect(searchSettings('permission').some((hit) => hit.group === 'permissions')).toBe(true)
    expect(searchSettings('zzzz-no-match')).toEqual([])
    expect(searchSettings('   ')).toEqual([])
  })
})
