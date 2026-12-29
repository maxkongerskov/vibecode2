// Phase 5 gate, sidecar side: EngineHost (the main-process owner of the sidecar) opens
// sessions with the composer's modes, turns renderer commands into protocol/v0 requests,
// and the next turn's request/events reflect the chip that changed. Uses the real
// vibecode2-headless binary against the scripted OpenAI-compatible mock backend.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { kindOf, type ServerMessage } from '@modules/protocol'
import { EngineHost, SidecarChannel, sanitizeCommand, sanitizeStartInput } from '@modules/engine-bridge'
import { startMockModel, type MockReply } from './helpers/mock-model'
import { makeProject, sidecarBinary } from './helpers/sidecar-harness'

interface ExitRecord {
  code: number | null
  signal: string | null
  stderr: string
  reason?: string
}

function eventSink(): {
  events: ServerMessage[]
  exits: ExitRecord[]
  onEvent(message: ServerMessage): void
  onExit(info: ExitRecord): void
  wait<T extends ServerMessage['type']>(type: T, timeoutMs?: number): Promise<Extract<ServerMessage, { type: T }>>
} {
  const events: ServerMessage[] = []
  const exits: ExitRecord[] = []
  const wait = async <T extends ServerMessage['type']>(
    type: T,
    timeoutMs = 20_000
  ): Promise<Extract<ServerMessage, { type: T }>> => {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const found = events.find((message) => message.type === type)
      if (found) return found as Extract<ServerMessage, { type: T }>
      if (Date.now() > deadline) {
        throw new Error(`timed out waiting for ${type}; saw: ${events.map((event) => event.type).join(', ') || '(none)'}`)
      }
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
  return {
    events,
    exits,
    onEvent: (message) => {
      events.push(message)
    },
    onExit: (info) => {
      exits.push(info)
    },
    wait
  }
}

function eventsOfType<T extends ServerMessage['type']>(sink: { events: ServerMessage[] }, type: T): number {
  return sink.events.filter((message) => kindOf(message) === 'event' && message.type === type).length
}

const TEXT_REPLY: MockReply = { chunks: [{ content: 'ok' }, { finish: 'stop' }, { usage: { prompt: 10, completion: 2 } }] }

const SHELL_TOUCH = (file: string, id = 'call_shell'): MockReply => ({
  chunks: [
    { toolCall: { id, name: 'run_shell', arguments: JSON.stringify({ command: `touch ${file}` }) } },
    { finish: 'tool_calls' }
  ]
})

describe('sanitizeStartInput', () => {
  const valid = {
    sessionId: 's-1',
    projectRoot: '/tmp/project',
    backend: { kind: 'custom', baseURL: 'http://127.0.0.1:1234/v1' },
    model: { id: 'qwen3-8b' },
    permission: 'build'
  }

  it('accepts a valid payload, trims strings, and keeps optional fields', () => {
    expect(sanitizeStartInput({ ...valid, sessionId: '  s-1  ', effort: 'high' })).toEqual({
      ...valid,
      effort: 'high'
    })
    expect(
      sanitizeStartInput({
        ...valid,
        backend: { kind: 'ollama' },
        model: { id: 'glm-5', displayName: 'GLM 5', contextLength: 256_000, supportsTools: true }
      })
    ).toEqual({
      sessionId: 's-1',
      projectRoot: '/tmp/project',
      backend: { kind: 'ollama' },
      model: { id: 'glm-5', displayName: 'GLM 5', contextLength: 256_000, supportsTools: true },
      permission: 'build'
    })
  })

  it('rejects malformed payloads', () => {
    expect(sanitizeStartInput(null)).toBeNull()
    expect(sanitizeStartInput([])).toBeNull()
    expect(sanitizeStartInput({ ...valid, sessionId: '' })).toBeNull()
    expect(sanitizeStartInput({ ...valid, sessionId: 'x'.repeat(121) })).toBeNull()
    expect(sanitizeStartInput({ ...valid, projectRoot: 'relative/path' })).toBeNull()
    expect(sanitizeStartInput({ ...valid, backend: { kind: 'cloud' } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, backend: { kind: 'custom', baseURL: '' } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, backend: { kind: 'custom', baseURL: 'x'.repeat(401) } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: '' } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', contextLength: 0 } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', contextLength: 1.5 } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', supportsTools: 'yes' } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, permission: 'admin' })).toBeNull()
    expect(sanitizeStartInput({ ...valid, effort: 'turbo' })).toBeNull()
  })

  it('refuses a backend key from the renderer: only main may attach one', () => {
    // A key arriving on the IPC payload means someone is trying to smuggle one past the
    // store; the whole start is refused rather than stripping the field and carrying on.
    expect(sanitizeStartInput({ ...valid, backend: { ...valid.backend, apiKey: 'smuggled' } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, backend: { kind: 'unslothStudio', apiKey: 'smuggled' } })).toBeNull()
  })
})

describe('sanitizeCommand', () => {
  it('accepts every engine command shape', () => {
    expect(sanitizeCommand({ type: 'user.message', text: '  hi  ' })).toEqual({ type: 'user.message', text: 'hi' })
    expect(sanitizeCommand({ type: 'mode.set', permission: 'plan' })).toEqual({ type: 'mode.set', permission: 'plan' })
    expect(sanitizeCommand({ type: 'mode.set', effort: 'max', permission: 'yolo' })).toEqual({
      type: 'mode.set',
      permission: 'yolo',
      effort: 'max'
    })
    expect(sanitizeCommand({ type: 'model.set', model: { id: 'm', contextLength: 8192 } })).toEqual({
      type: 'model.set',
      model: { id: 'm', contextLength: 8192 }
    })
    expect(sanitizeCommand({ type: 'model.set', backend: { kind: 'lmStudio' } })).toEqual({
      type: 'model.set',
      backend: { kind: 'lmStudio' }
    })
    expect(sanitizeCommand({ type: 'approval.decision', requestId: 'r1', decision: 'always' })).toEqual({
      type: 'approval.decision',
      requestId: 'r1',
      decision: 'always'
    })
    expect(sanitizeCommand({ type: 'question.answer', requestId: 'q1', answer: 'Blue' })).toEqual({
      type: 'question.answer',
      requestId: 'q1',
      answer: 'Blue'
    })
    expect(sanitizeCommand({ type: 'cancel' })).toEqual({ type: 'cancel' })
    expect(sanitizeCommand({ type: 'close' })).toEqual({ type: 'close' })
  })

  it('rejects malformed commands', () => {
    expect(sanitizeCommand(null)).toBeNull()
    expect(sanitizeCommand({ type: 'shell.exec', command: 'rm -rf /' })).toBeNull()
    expect(sanitizeCommand({ type: 'user.message', text: '   ' })).toBeNull()
    expect(sanitizeCommand({ type: 'mode.set' })).toBeNull()
    expect(sanitizeCommand({ type: 'mode.set', permission: 'god' })).toBeNull()
    expect(sanitizeCommand({ type: 'mode.set', effort: 'none' })).toBeNull()
    expect(sanitizeCommand({ type: 'model.set' })).toBeNull()
    expect(sanitizeCommand({ type: 'model.set', model: { id: '' } })).toBeNull()
    expect(sanitizeCommand({ type: 'model.set', backend: { kind: 'openai' } })).toBeNull()
    expect(sanitizeCommand({ type: 'approval.decision', requestId: 'r1', decision: 'maybe' })).toBeNull()
    expect(sanitizeCommand({ type: 'approval.decision', decision: 'once' })).toBeNull()
    expect(sanitizeCommand({ type: 'question.answer', requestId: 'q1', answer: '' })).toBeNull()
  })
})

describe('EngineHost + the real sidecar', () => {
  it('reports thinking support per model and puts the chosen effort in the next request', async () => {
    const project = makeProject()
    const mock = await startMockModel('qwen3-8k', [TEXT_REPLY, TEXT_REPLY])
    const sink = eventSink()
    const host = new EngineHost({
      binaryPath: sidecarBinary(),
      clientVersion: '0.0.1',
      onEvent: sink.onEvent,
      onExit: sink.onExit
    })
    try {
      const started = await host.start({
        sessionId: 's-think',
        projectRoot: project.root,
        backend: { kind: 'custom', baseURL: mock.url },
        model: { id: 'qwen3-8k', contextLength: 32_768 },
        permission: 'build',
        effort: 'medium'
      })
      expect(started).toEqual({ ok: true, sessionId: 's-think', thinkingSupported: true })

      // Turn 1 goes out with the effort chosen at connect.
      expect(await host.command({ type: 'user.message', text: 'first' })).toMatchObject({ ok: true })
      await sink.wait('turn.finished')
      const firstBody = mock.requests[0]?.body as { reasoning_effort?: string }
      expect(firstBody.reasoning_effort).toBe('medium')

      // Chip change → one mode.set; the NEXT turn's request reflects it.
      expect(await host.command({ type: 'mode.set', effort: 'high' })).toEqual({ ok: true })
      sink.events.length = 0
      expect(await host.command({ type: 'user.message', text: 'second' })).toMatchObject({ ok: true })
      await sink.wait('turn.finished')
      const secondBody = mock.requests[1]?.body as { reasoning_effort?: string }
      expect(secondBody.reasoning_effort).toBe('high')
      expect(eventsOfType(sink, 'message.assistant')).toBeGreaterThan(0)

      // Guards that never reach the sidecar.
      expect(await host.command({ type: 'mode.set' })).toMatchObject({ ok: false, code: 'bad_request' })
      expect(await host.command({ type: 'model.set' })).toMatchObject({ ok: false, code: 'bad_request' })

      // model.set acks through the sidecar.
      expect(await host.command({ type: 'model.set', model: { id: 'qwen3-8k' } })).toEqual({ ok: true })
      expect(await host.command({ type: 'model.set', backend: { kind: 'lmStudio' } })).toEqual({ ok: true })

      expect(await host.command({ type: 'close' })).toEqual({ ok: true })
      expect(host.hasSession).toBe(false)
      expect(await host.command({ type: 'cancel' })).toMatchObject({ ok: false, code: 'transport' })
    } finally {
      host.dispose()
      await mock.close()
      project.cleanup()
    }
  })

  it('reports thinkingSupported false for a non-reasoning model id', async () => {
    const project = makeProject()
    const mock = await startMockModel('mock-model', [])
    const sink = eventSink()
    const host = new EngineHost({ binaryPath: sidecarBinary(), clientVersion: '0.0.1', onEvent: sink.onEvent })
    try {
      const started = await host.start({
        sessionId: 's-plain',
        projectRoot: project.root,
        backend: { kind: 'custom', baseURL: mock.url },
        model: { id: 'mock-model' },
        permission: 'build'
      })
      expect(started).toEqual({ ok: true, sessionId: 's-plain', thinkingSupported: false })
      expect(await host.command({ type: 'close' })).toEqual({ ok: true })
    } finally {
      host.dispose()
      await mock.close()
      project.cleanup()
    }
  })

  it('plan mode refuses a mutating shell command; switching to build turns the next one into an approval', async () => {
    const project = makeProject()
    const mock = await startMockModel('mock-model', [
      SHELL_TOUCH('PLAN_SHOULD_NOT_RUN'),
      { chunks: [{ content: 'I cannot change files in plan mode.' }, { finish: 'stop' }] },
      SHELL_TOUCH('BUILD_ASK', 'call_shell_2'),
      { chunks: [{ content: 'Stopped.' }, { finish: 'stop' }] }
    ])
    const sink = eventSink()
    const host = new EngineHost({ binaryPath: sidecarBinary(), clientVersion: '0.0.1', onEvent: sink.onEvent })
    try {
      expect(
        await host.start({
          sessionId: 's-plan',
          projectRoot: project.root,
          backend: { kind: 'custom', baseURL: mock.url },
          model: { id: 'mock-model' },
          permission: 'plan'
        })
      ).toMatchObject({ ok: true })

      // Plan-only: the model asks for a mutation; the sidecar refuses at dispatch —
      // no approval is requested and the file is never created.
      expect(await host.command({ type: 'user.message', text: 'make a file' })).toMatchObject({ ok: true })
      await sink.wait('turn.finished')
      expect(existsSync(join(project.root, 'PLAN_SHOULD_NOT_RUN'))).toBe(false)
      expect(eventsOfType(sink, 'approval.requested')).toBe(0)
      const planResult = sink.events.find((message) => message.type === 'tool.result')
      expect(planResult).toMatchObject({ result: { isError: true } })

      // Permission chip → build: the next mutating call waits for the approval desk.
      expect(await host.command({ type: 'mode.set', permission: 'build' })).toEqual({ ok: true })
      sink.events.length = 0
      expect(await host.command({ type: 'user.message', text: 'make another file' })).toMatchObject({ ok: true })
      const requested = await sink.wait('approval.requested')
      expect(requested).toMatchObject({ toolName: 'run_shell' })
      expect(requested.command).toContain('BUILD_ASK')
      expect(mock.requests).toHaveLength(3)
      expect(eventsOfType(sink, 'approval.settled')).toBe(0)

      expect(await host.command({ type: 'approval.decision', requestId: requested.id, decision: 'deny' })).toEqual({
        ok: true
      })
      await sink.wait('approval.settled')
      await sink.wait('turn.finished')
      expect(existsSync(join(project.root, 'BUILD_ASK'))).toBe(false)
      expect(sink.events.find((message) => message.type === 'approval.settled')).toMatchObject({ decision: 'deny' })

      expect(await host.command({ type: 'close' })).toEqual({ ok: true })
    } finally {
      host.dispose()
      await mock.close()
      project.cleanup()
    }
  })

  it('suspends on ask_user until question.answer arrives, then finishes the turn', async () => {
    const project = makeProject()
    const mock = await startMockModel('mock-model', [
      {
        chunks: [
          { toolCall: { id: 'call_ask', name: 'ask_user', arguments: '{"question":"Which colour?","options":["Red","Blue"]}' } },
          { finish: 'tool_calls' }
        ]
      },
      { chunks: [{ content: 'Going with Blue.' }, { finish: 'stop' }] }
    ])
    const sink = eventSink()
    const host = new EngineHost({ binaryPath: sidecarBinary(), clientVersion: '0.0.1', onEvent: sink.onEvent })
    try {
      await host.start({
        sessionId: 's-ask',
        projectRoot: project.root,
        backend: { kind: 'custom', baseURL: mock.url },
        model: { id: 'mock-model' },
        permission: 'build'
      })
      expect(await host.command({ type: 'user.message', text: 'ask me' })).toMatchObject({ ok: true })
      const asked = await sink.wait('question.asked')
      expect(asked).toMatchObject({ question: 'Which colour?', options: ['Red', 'Blue'] })
      expect(mock.requests).toHaveLength(1)

      expect(await host.command({ type: 'question.answer', requestId: asked.id, answer: 'Blue' })).toEqual({ ok: true })
      await sink.wait('turn.finished')
      const result = sink.events.find((message) => message.type === 'tool.result')
      expect(JSON.stringify(result)).toContain('Blue')
      expect(await host.command({ type: 'close' })).toEqual({ ok: true })
    } finally {
      host.dispose()
      await mock.close()
      project.cleanup()
    }
  })

  it('cancel ends the streaming turn as cancelled and the session accepts the next turn', async () => {
    const project = makeProject()
    const mock = await startMockModel('mock-model', [
      { holdOpen: true, chunks: [{ content: 'Partial thought…' }] },
      { chunks: [{ content: 'Back online.' }, { finish: 'stop' }] }
    ])
    const sink = eventSink()
    const host = new EngineHost({ binaryPath: sidecarBinary(), clientVersion: '0.0.1', onEvent: sink.onEvent })
    try {
      await host.start({
        sessionId: 's-cancel',
        projectRoot: project.root,
        backend: { kind: 'custom', baseURL: mock.url },
        model: { id: 'mock-model' },
        permission: 'build'
      })
      expect(await host.command({ type: 'user.message', text: 'Think forever' })).toMatchObject({ ok: true })
      await sink.wait('text.delta')
      expect(await host.command({ type: 'cancel' })).toEqual({ ok: true })
      const finished = await sink.wait('turn.finished')
      expect(finished).toMatchObject({ reason: 'cancelled' })

      sink.events.length = 0
      expect(await host.command({ type: 'user.message', text: 'Are you there?' })).toMatchObject({ ok: true })
      expect(await sink.wait('turn.finished')).toMatchObject({ reason: 'stop' })
      expect(await host.command({ type: 'close' })).toEqual({ ok: true })
    } finally {
      host.dispose()
      await mock.close()
      project.cleanup()
    }
  })

  it('probe lists the local backend models through the same host', async () => {
    const mock = await startMockModel('qwen3-8k', [])
    const host = new EngineHost({ binaryPath: sidecarBinary(), clientVersion: '0.0.1', onEvent: () => undefined })
    try {
      const probe = await host.probe(mock.url)
      expect(probe.ok).toBe(true)
      expect(probe.models.map((model) => model.id)).toEqual(['qwen3-8k'])
      expect(probe.baseURL).toBe(mock.url)
    } finally {
      host.dispose()
      await mock.close()
    }
  })

  it('a missing sidecar binary fails with a transport error instead of throwing', async () => {
    const sink = eventSink()
    const host = new EngineHost({ binaryPath: '/nonexistent/vibecode2-headless', clientVersion: '0.0.1', onEvent: sink.onEvent, onExit: sink.onExit })
    try {
      const started = await host.start({
        sessionId: 's-bad',
        projectRoot: '/tmp',
        backend: { kind: 'custom', baseURL: 'http://127.0.0.1:1/v1' },
        model: { id: 'm' },
        permission: 'build'
      })
      expect(started.ok).toBe(false)
      expect(started.code).toBe('transport')
    } finally {
      host.dispose()
    }
  })
})

describe('SidecarChannel transport failures', () => {
  it('hello on a missing binary resolves with a transport error and reports the exit', async () => {
    const exits: ExitRecord[] = []
    const channel = new SidecarChannel({
      binaryPath: '/nonexistent/vibecode2-headless',
      clientName: 'tests',
      clientVersion: '0.0.1',
      onEvent: () => undefined,
      onExit: (info) => exits.push(info)
    })
    channel.start()
    const ready = await channel.hello()
    expect(ready).toMatchObject({ ok: false, code: 'transport' })
    expect(await channel.request((id) => ({ type: 'cancel', id, sessionId: 's' }))).toMatchObject({ ok: false, code: 'transport' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(exits.length).toBeGreaterThan(0)
  })
})
