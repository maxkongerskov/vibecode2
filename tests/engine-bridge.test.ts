// Phase 5 gate, sidecar side: EngineHost (the main-process owner of the sidecar) opens
// sessions with the composer's modes, turns renderer commands into protocol/v0 requests,
// and the next turn's request/events reflect the chip that changed. Uses the real
// vibecode2-headless binary against the scripted OpenAI-compatible mock backend.
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { kindOf, type ServerMessage } from '@modules/protocol'
import {
  DirectSandboxRuntime,
  EngineHost,
  EngineSessionPool,
  SidecarChannel,
  buildSandboxProfile,
  sanitizeCommand,
  sanitizeStartInput
} from '@modules/engine-bridge'
import { validateLocalBackendURL } from '@modules/protocol'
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
        model: {
          id: 'glm-5',
          displayName: 'GLM 5',
          contextLength: 256_000,
          parameterCountB: 32,
          supportsTools: true,
          supportsThinking: true,
          supportsVision: false,
          family: 'glm',
          quantization: 'Q4_K_M',
          compatibility: {
            maxTokensField: 'max_completion_tokens',
            streamUsage: false,
            reasoningField: 'reasoning_content',
            requireReasoning: true,
            requireAssistantAfterTool: true,
            requireFinishReason: true
          }
        }
      })
    ).toEqual({
      sessionId: 's-1',
      projectRoot: '/tmp/project',
      backend: { kind: 'ollama' },
      model: {
        id: 'glm-5',
        displayName: 'GLM 5',
        contextLength: 256_000,
        parameterCountB: 32,
        supportsTools: true,
        supportsThinking: true,
        supportsVision: false,
        family: 'glm',
        quantization: 'Q4_K_M',
        compatibility: {
          maxTokensField: 'max_completion_tokens',
          streamUsage: false,
          reasoningField: 'reasoning_content',
          requireReasoning: true,
          requireAssistantAfterTool: true,
          requireFinishReason: true
        }
      },
      permission: 'build'
    })
  })

  it('keeps a per-session sandbox override and refuses non-boolean values', () => {
    expect(sanitizeStartInput({ ...valid, sandbox: false })).toMatchObject({ sandbox: false })
    expect(sanitizeStartInput({ ...valid, sandbox: true })).toMatchObject({ sandbox: true })
    expect(sanitizeStartInput({ ...valid, sandbox: 'no' })).toBeNull()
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
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', supportsThinking: 'yes' } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', supportsVision: 1 } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', family: '' } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', quantization: '' } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', quantization: 'x'.repeat(65) } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', parameterCountB: 0 } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', parameterCountB: 1e9 } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', compatibility: { maxTokensField: 'bogus' } } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', compatibility: { reasoningField: 'role' } } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', compatibility: { reasoningField: 'bad-key' } } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', compatibility: { streamUsage: 'yes' } } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, model: { id: 'm', compatibility: [] } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, permission: 'admin' })).toBeNull()
    expect(sanitizeStartInput({ ...valid, effort: 'turbo' })).toBeNull()
  })

  it('keeps chatKey, history and mainCheckout, and refuses public cloud endpoints', () => {
    expect(
      sanitizeStartInput({
        ...valid,
        chatKey: 'chat-1',
        history: '[{"role":"user","content":"hi"}]',
        mainCheckout: '/tmp/project'
      })
    ).toMatchObject({ chatKey: 'chat-1', history: '[{"role":"user","content":"hi"}]', mainCheckout: '/tmp/project' })
    expect(sanitizeStartInput({ ...valid, backend: { kind: 'custom', baseURL: 'https://api.openai.com/v1' } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, backend: { kind: 'custom', baseURL: 'https://example.com/v1' } })).toBeNull()
    expect(sanitizeStartInput({ ...valid, mainCheckout: 'relative' })).toBeNull()
    expect(sanitizeStartInput({ ...valid, history: 42 })).toBeNull()
    // Local-only policy: loopback, LAN names and private addresses stay usable; cloud hosts refuse.
    expect(validateLocalBackendURL('http://127.0.0.1:11434/v1').ok).toBe(true)
    expect(validateLocalBackendURL('http://studio.local:8888').baseURL).toBe('http://studio.local:8888/v1')
    expect(validateLocalBackendURL('http://192.168.1.20:1234/v1').ok).toBe(true)
    expect(validateLocalBackendURL('https://api.openai.com/v1').ok).toBe(false)
    expect(validateLocalBackendURL('https://openrouter.ai/api/v1').ok).toBe(false)
    expect(validateLocalBackendURL('http://example.com/v1').ok).toBe(false)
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
    expect(sanitizeCommand({ type: 'user.message', text: 'expanded', displayText: '/review @file:src/a.ts' })).toEqual({
      type: 'user.message',
      text: 'expanded',
      displayText: '/review @file:src/a.ts'
    })
    expect(sanitizeCommand({ type: 'user.message', text: 'expanded', displayText: 42 })).toBeNull()
    expect(
      sanitizeCommand({ type: 'user.message', text: 'look', images: [' /tmp/a.png ', '/tmp/b.png'] })
    ).toEqual({ type: 'user.message', text: 'look', images: ['/tmp/a.png', '/tmp/b.png'] })
    expect(sanitizeCommand({ type: 'user.message', text: 'look', images: ['a', 'b', 'c', 'd', 'e'] })).toBeNull()
    expect(sanitizeCommand({ type: 'user.message', text: 'look', images: [''] })).toBeNull()
    expect(
      sanitizeCommand({
        type: 'user.message',
        text: 'expanded',
        displayText: 'inspect this',
        attachments: [{ kind: 'folder', name: ' Notes ', path: ' /Users/me/Desktop/Notes ' }]
      })
    ).toEqual({
      type: 'user.message',
      text: 'expanded',
      displayText: 'inspect this',
      attachments: [{ kind: 'folder', name: 'Notes', path: '/Users/me/Desktop/Notes' }]
    })
    expect(sanitizeCommand({ type: 'user.message', text: 'look', attachments: 'folder' })).toBeNull()
    expect(sanitizeCommand({ type: 'user.message', text: 'look', attachments: [{ kind: 'folder' }] })).toBeNull()
    expect(sanitizeCommand({ type: 'user.message', text: 'look', attachments: [{ kind: 'archive', name: 'x' }] })).toBeNull()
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
    expect(sanitizeCommand({ type: 'context.compact' })).toEqual({ type: 'context.compact' })
    expect(sanitizeCommand({ type: 'context.compact', focus: '  keep auth  ' })).toEqual({
      type: 'context.compact',
      focus: 'keep auth'
    })
    expect(sanitizeCommand({ type: 'checkpoint.list' })).toEqual({ type: 'checkpoint.list' })
    const resume = { type: 'turn.resume', chatKey: 'chat', turnId: '622e45de-fdf8-465b-bd45-ea30d6b19fc4' }
    expect(sanitizeCommand({ ...resume, text: 'do something else' })).toEqual(resume)
    expect(sanitizeCommand({ ...resume, chatKey: undefined })).toBeNull()
    for (const turnId of [undefined, '', 't-1', `../${resume.turnId}`]) expect(sanitizeCommand({ ...resume, turnId })).toBeNull()
    expect(sanitizeCommand({ type: 'checkpoint.restore' })).toEqual({ type: 'checkpoint.restore' })
    expect(sanitizeCommand({ type: 'checkpoint.restore', turnId: 't-1' })).toEqual({ type: 'checkpoint.restore', turnId: 't-1' })
    expect(sanitizeCommand({ type: 'checkpoint.restore', turnId: '  ' })).toBeNull()
    expect(sanitizeCommand({ type: 'checkpoint.restore', rewind: true })).toEqual({ type: 'checkpoint.restore', rewind: true })
    expect(sanitizeCommand({ type: 'checkpoint.restore', turnId: 't-1', rewind: true })).toEqual({
      type: 'checkpoint.restore',
      turnId: 't-1',
      rewind: true
    })
    expect(sanitizeCommand({ type: 'checkpoint.restore', rewind: 'yes' })).toBeNull()
    expect(sanitizeCommand({ type: 'jobs.list' })).toEqual({ type: 'jobs.list' })
    expect(sanitizeCommand({ type: 'jobs.kill', taskId: 't-1' })).toEqual({ type: 'jobs.kill', taskId: 't-1' })
    expect(sanitizeCommand({ type: 'jobs.kill', taskId: '  ' })).toBeNull()
    expect(sanitizeCommand({ type: 'cancel' })).toEqual({ type: 'cancel' })
    expect(sanitizeCommand({ type: 'close' })).toEqual({ type: 'close' })
  })

  it('rejects malformed commands', () => {
    expect(sanitizeCommand(null)).toBeNull()
    expect(sanitizeCommand({ type: 'shell.exec', command: 'rm -rf /' })).toBeNull()
    expect(sanitizeCommand({ type: 'user.message', text: '   ' })).toBeNull()
    expect(sanitizeCommand({ type: 'user.steer', text: '  focus now  ' })).toEqual({ type: 'user.steer', text: 'focus now' })
    expect(sanitizeCommand({ type: 'user.steer', text: '   ' })).toBeNull()
    expect(sanitizeCommand({ type: 'mode.set' })).toBeNull()
    expect(sanitizeCommand({ type: 'mode.set', permission: 'god' })).toBeNull()
    expect(sanitizeCommand({ type: 'mode.set', effort: 'none' })).toBeNull()
    expect(sanitizeCommand({ type: 'model.set' })).toBeNull()
    expect(sanitizeCommand({ type: 'model.set', model: { id: '' } })).toBeNull()
    expect(sanitizeCommand({ type: 'model.set', backend: { kind: 'not-a-backend' } })).toBeNull()
    expect(sanitizeCommand({ type: 'approval.decision', requestId: 'r1', decision: 'maybe' })).toBeNull()
    expect(sanitizeCommand({ type: 'approval.decision', decision: 'once' })).toBeNull()
    expect(sanitizeCommand({ type: 'question.answer', requestId: 'q1', answer: '' })).toBeNull()
    expect(sanitizeCommand({ type: 'context.compact', focus: '   ' })).toBeNull()
    expect(sanitizeCommand({ type: 'context.compact', focus: 'x'.repeat(4001) })).toBeNull()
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

describe('sandbox profile and multi-session pool', () => {
  it('builds a Seatbelt profile that hides untrusted config files and fences the main checkout', () => {
    const profile = buildSandboxProfile({
      workdir: '/tmp/vc2-worktree',
      mainCheckout: '/tmp/vc2-main',
      engineHome: '/tmp/vc2-store/engine',
      storeDir: '/tmp/vc2-store'
    })
    expect(profile).toContain('(deny file-read-data file-read-metadata')
    expect(profile).toContain('\\\\.mcp\\\\.json$')
    expect(profile).toContain('\\\\.claude/settings\\\\.json$')
    expect(profile).toContain('\\\\.agentos/permissions\\\\.json$')
    expect(profile).toContain('(subpath "/tmp/vc2-worktree")')
    expect(profile).toContain('(deny file-write* file-write-create (subpath "/tmp/vc2-main"))')
  })

  it('runs an approved shell command through the sandboxed sidecar and writes inside the project', async () => {
    const project = makeProject()
    const mock = await startMockModel('mock-model', [
      SHELL_TOUCH('SANDBOX_OK'),
      { chunks: [{ content: 'Touched.' }, { finish: 'stop' }] }
    ])
    const sink = eventSink()
    const storeDir = mkdtempSync(join(tmpdir(), 'vibecode2-sandbox-test-'))
    const host = new EngineHost({
      binaryPath: sidecarBinary(),
      clientVersion: '0.0.1',
      sandbox: { storeDir },
      onEvent: sink.onEvent,
      onExit: sink.onExit
    })
    try {
      expect(
        await host.start({
          sessionId: 's-sandbox',
          projectRoot: project.root,
          backend: { kind: 'custom', baseURL: mock.url },
          model: { id: 'mock-model' },
          permission: 'build'
        })
      ).toMatchObject({ ok: true })
      expect(await host.command({ type: 'user.message', text: 'touch it' })).toMatchObject({ ok: true })
      const requested = await sink.wait('approval.requested')
      expect(await host.command({ type: 'approval.decision', requestId: requested.id, decision: 'once' })).toEqual({ ok: true })
      await sink.wait('turn.finished')
      const result = sink.events.find((message) => message.type === 'tool.result')
      expect(result).toMatchObject({ result: { isError: false, content: expect.stringContaining('[seatbelt: session]') } })
      expect(existsSync(join(project.root, 'SANDBOX_OK'))).toBe(true)
      expect(await host.command({ type: 'close' })).toEqual({ ok: true })
    } finally {
      host.dispose()
      await mock.close()
      project.cleanup()
      rmSync(storeDir, { recursive: true, force: true })
    }
  })

  it('Full access with sandbox disabled writes outside the project workspace', async () => {
    const project = makeProject()
    const outsideDir = mkdtempSync(join(tmpdir(), 'vibecode2-outside-'))
    const outside = join(outsideDir, 'desktop-like.txt')
    const mock = await startMockModel('mock-model', [
      SHELL_TOUCH(outside),
      { chunks: [{ content: 'Created it.' }, { finish: 'stop' }] },
      ...Array.from({ length: 6 }, () => ({ chunks: [{ content: 'Done.' }, { finish: 'stop' }] }))
    ])
    const sink = eventSink()
    const storeDir = mkdtempSync(join(tmpdir(), 'vibecode2-sandbox-off-test-'))
    const host = new EngineHost({
      binaryPath: sidecarBinary(),
      clientVersion: '0.0.1',
      sandbox: { storeDir },
      onEvent: sink.onEvent,
      onExit: sink.onExit
    })
    try {
      expect(
        await host.start({
          sessionId: 's-full-off',
          projectRoot: project.root,
          backend: { kind: 'custom', baseURL: mock.url },
          model: { id: 'mock-model' },
          permission: 'full',
          sandbox: false
        })
      ).toMatchObject({ ok: true })
      expect(await host.command({ type: 'user.message', text: 'touch outside' })).toMatchObject({ ok: true })
      await sink.wait('turn.finished')
      expect(sink.events.some((message) => message.type === 'approval.requested')).toBe(false)
      const result = sink.events.find((message) => message.type === 'tool.result')
      expect(result).toMatchObject({ result: { isError: false, content: expect.stringContaining('[seatbelt: off]') } })
      expect(existsSync(outside)).toBe(true)
      expect(await host.command({ type: 'close' })).toEqual({ ok: true })
    } finally {
      host.dispose()
      await mock.close()
      project.cleanup()
      rmSync(outsideDir, { recursive: true, force: true })
      rmSync(storeDir, { recursive: true, force: true })
    }
  })

  it('never evicts a running turn and notifies the released idle chat', async () => {
    const project = makeProject()
    const mock = await startMockModel('mock-model', [{ chunks: [{ content: 'Waiting here.' }], holdOpen: true }])
    const sink = eventSink()
    const released: string[] = []
    const pool = new EngineSessionPool({
      binaryPath: sidecarBinary(), clientVersion: '0.0.1', maxSessions: 1,
      onEvent: (_, message) => sink.onEvent(message), onExit: key => released.push(key)
    })
    const start = (sessionId: string) => pool.start(sessionId, {
      sessionId, projectRoot: project.root, backend: { kind: 'custom', baseURL: mock.url },
      model: { id: 'mock-model' }, permission: 'approve'
    })
    try {
      const first = start('a')
      expect(await start('b')).toMatchObject({ ok: false, code: 'busy' })
      expect(await first).toMatchObject({ ok: true })
      const request = pool.command('a', { type: 'user.message', text: 'Hello' })
      expect(await start('b')).toMatchObject({ ok: false, code: 'busy' })
      expect(await request).toMatchObject({ ok: true })
      await sink.wait('text.delta')
      expect(await start('b')).toMatchObject({ ok: false, code: 'busy' })
      expect(released).toEqual([])
      expect(await pool.command('a', { type: 'cancel' })).toMatchObject({ ok: true })
      await sink.wait('turn.finished')
      expect(await start('b')).toMatchObject({ ok: true })
      expect(released).toEqual(['a'])
      expect(pool.keys()).toEqual(['b'])
    } finally {
      pool.dispose()
      await mock.close()
      project.cleanup()
    }
  })

  it('keeps two chat keys on independent sidecars and isolates their events', async () => {
    const projectA = makeProject()
    const projectB = makeProject()
    const mockA = await startMockModel('mock-a', [{ chunks: [{ content: 'Answer from A.' }, { finish: 'stop' }] }])
    const mockB = await startMockModel('mock-b', [
      { chunks: [{ content: 'Answer from B.' }, { finish: 'stop' }] },
      { chunks: [{ content: 'B again.' }, { finish: 'stop' }] }
    ])
    const events = new Map<string, ServerMessage[]>()
    const exits: string[] = []
    const storeDir = mkdtempSync(join(tmpdir(), 'vibecode2-pool-test-'))
    const pool = new EngineSessionPool({
      binaryPath: sidecarBinary(),
      clientVersion: '0.0.1',
      sandboxRuntimeFactory: () => new DirectSandboxRuntime({ storeDir }),
      onEvent: (chatKey, message) => {
        const list = events.get(chatKey) ?? []
        list.push(message)
        events.set(chatKey, list)
      },
      onExit: (chatKey) => exits.push(chatKey)
    })
    try {
      expect(
        await pool.start('chat-a', {
          sessionId: 's-a',
          projectRoot: projectA.root,
          backend: { kind: 'custom', baseURL: mockA.url },
          model: { id: 'mock-a' },
          permission: 'build'
        })
      ).toMatchObject({ ok: true })
      expect(
        await pool.start('chat-b', {
          sessionId: 's-b',
          projectRoot: projectB.root,
          backend: { kind: 'custom', baseURL: mockB.url },
          model: { id: 'mock-b' },
          permission: 'build'
        })
      ).toMatchObject({ ok: true })
      expect(pool.stats().sessions).toBe(2)

      expect(await pool.command('chat-a', { type: 'user.message', text: 'hello A' })).toMatchObject({ ok: true })
      expect(await pool.command('chat-b', { type: 'user.message', text: 'hello B' })).toMatchObject({ ok: true })
      const deadline = Date.now() + 20_000
      const done = (key: string): boolean =>
        (events.get(key) ?? []).some((message) => message.type === 'turn.finished')
      while (Date.now() < deadline && !(done('chat-a') && done('chat-b'))) {
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      expect(done('chat-a')).toBe(true)
      expect(done('chat-b')).toBe(true)
      const textA = JSON.stringify(events.get('chat-a') ?? [])
      const textB = JSON.stringify(events.get('chat-b') ?? [])
      expect(textA).toContain('Answer from A.')
      expect(textA).not.toContain('Answer from B.')
      expect(textB).toContain('Answer from B.')
      expect(textB).not.toContain('Answer from A.')
      // Closing chat A leaves chat B alive and able to take its next turn.
      await pool.close('chat-a')
      expect(pool.stats().sessions).toBe(1)
      expect(await pool.command('chat-a', { type: 'cancel' })).toMatchObject({ ok: false, code: 'transport' })
      expect(await pool.command('chat-b', { type: 'user.message', text: 'again B' })).toMatchObject({ ok: true })
      const deadline2 = Date.now() + 20_000
      let finishes = (events.get('chat-b') ?? []).filter((message) => message.type === 'turn.finished').length
      while (Date.now() < deadline2 && finishes < 2) {
        await new Promise((resolve) => setTimeout(resolve, 20))
        finishes = (events.get('chat-b') ?? []).filter((message) => message.type === 'turn.finished').length
      }
      expect(finishes).toBe(2)
      expect(JSON.stringify(events.get('chat-b') ?? [])).toContain('B again.')
    } finally {
      pool.dispose()
      await mockA.close()
      await mockB.close()
      projectA.cleanup()
      projectB.cleanup()
      rmSync(storeDir, { recursive: true, force: true })
    }
  })
})

describe('SidecarChannel transport failures', () => {
  it.each(['loss', 'close'])('settles every outstanding request on process %s without waiting for a timeout', async mode => {
    const exits: ExitRecord[] = []
    const channel = new SidecarChannel({
      binaryPath: process.execPath, args: ['-e', 'process.stdin.resume()'],
      clientName: 'tests', clientVersion: '0.0.1', onEvent: () => undefined, onExit: info => exits.push(info)
    })
    channel.start()
    try {
      const first = channel.hello()
      const second = channel.request(id => ({ type: 'cancel', id, sessionId: 's' }))
      if (mode === 'loss') channel.interruptForTest()
      else await channel.close()
      expect(await Promise.all([first, second])).toMatchObject([
        { ok: false, code: 'transport' }, { ok: false, code: 'transport' }
      ])
      expect(exits).toHaveLength(mode === 'loss' ? 1 : 0)
      expect(channel.running).toBe(false)
    } finally {
      channel.kill()
    }
  }, 3000)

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
