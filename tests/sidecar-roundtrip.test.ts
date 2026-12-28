// Phase 1 gate: a TS protocol client talks to the real vibecode2-headless binary, which
// drives the pinned AgentCore loop against a scripted OpenAI-compatible mock backend.
// Every server line is validated by @modules/protocol. Event streams are pinned in
// fixtures/transcripts/*.jsonl (event lines only — acks and replies stay in the test).
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { kindOf, type PermissionRule, type ServerMessage } from '@modules/protocol'
import { startMockModel, type MockModel, type MockReply } from './helpers/mock-model'
import {
  expectFixture,
  makeProject,
  normalizeTranscript,
  SidecarClient,
  sidecarBinary
} from './helpers/sidecar-harness'

const SESSION = 'session-1'

type Permission = 'plan' | 'build' | 'edit' | 'yolo'

interface Scenario {
  client: SidecarClient
  mock: MockModel
  projectRoot: string
  finish(): Promise<void>
}

async function startScenario(
  script: MockReply[],
  permission: Permission = 'build',
  rules?: PermissionRule[]
): Promise<Scenario> {
  const project = makeProject()
  const mock = await startMockModel('mock-model', script)
  const client = new SidecarClient(sidecarBinary())
  let closed = false
  const finish = async (): Promise<void> => {
    if (closed) return
    closed = true
    try {
      await client.close()
    } finally {
      await mock.close()
      project.cleanup()
    }
  }
  try {
    const ready = await client.request(
      { type: 'hello', id: 1, client: 'vibecode2-tests', clientVersion: '0.0.1', protocolVersion: 0 },
      (m) => m.type === 'ready' && m.replyTo === 1
    )
    expect(ready).toMatchObject({ type: 'ready', protocolVersion: 0, engine: 'AgentCore' })
    const started = await client.request(
      {
        type: 'session.start',
        id: 2,
        sessionId: SESSION,
        projectRoot: project.root,
        backend: { kind: 'custom', baseURL: mock.url },
        model: { id: 'mock-model' },
        permission,
        ...(rules ? { rules } : {})
      },
      (m) => m.type === 'session.started' && m.replyTo === 2
    )
    expect(started).toMatchObject({ type: 'session.started', sessionId: SESSION })
  } catch (error) {
    await finish()
    throw error
  }
  return { client, mock, projectRoot: project.root, finish }
}

async function closeSession(client: SidecarClient, id: number): Promise<void> {
  const ack = await client.request({ type: 'session.close', id, sessionId: SESSION }, (m) => m.type === 'ack' && m.replyTo === id)
  expect(ack.type).toBe('ack')
}

function eventTypes(transcript: ServerMessage[]): string[] {
  return transcript.filter((m) => kindOf(m) === 'event').map((m) => m.type)
}

/** Normalized event-only stream: the fixture format (replies/acks are not recorded). */
function normalizedEvents(scenario: Scenario): unknown[] {
  return normalizeTranscript(
    scenario.client.transcript.filter((m) => kindOf(m) === 'event'),
    [scenario.projectRoot]
  )
}

describe('sidecar protocol conformance', () => {
  it('answers bad lines with error replies and keeps the stream open', async () => {
    const client = new SidecarClient(sidecarBinary())
    try {
      const wrong = await client.request(
        { type: 'hello', id: 1, client: 'tests', clientVersion: '0.0.1', protocolVersion: 7 },
        (m) => m.type === 'error' && m.replyTo === 1
      )
      expect(wrong).toMatchObject({ type: 'error', code: 'wrong_version' })

      client.writeRaw('{"type":"warp","id":2}\n')
      expect(await client.next((m) => m.type === 'error' && m.replyTo === 2)).toMatchObject({ code: 'unknown_type' })

      client.writeRaw('{"id":3}\n')
      expect(await client.next((m) => m.type === 'error' && m.replyTo === 3)).toMatchObject({ code: 'bad_request' })

      client.writeRaw('this is not json\n')
      const noReplyTo = await client.next((m) => m.type === 'error' && m.replyTo === undefined)
      expect(noReplyTo).toMatchObject({ type: 'error', code: 'bad_json' })
      expect('replyTo' in noReplyTo).toBe(false)

      // Structurally invalid client message: rejected, process survives.
      client.writeRaw('{"type":"user.message","id":4,"sessionId":"x"}\n')
      expect(await client.next((m) => m.type === 'error' && m.replyTo === 4)).toMatchObject({ code: 'bad_request' })

      const ready = await client.request(
        { type: 'hello', id: 5, client: 'tests', clientVersion: '0.0.1', protocolVersion: 0 },
        (m) => m.type === 'ready' && m.replyTo === 5
      )
      expect(ready).toMatchObject({ protocolVersion: 0, engine: 'AgentCore' })
    } finally {
      await client.close()
    }
  })

  it('validates session.start and session-scoped requests', async () => {
    const client = new SidecarClient(sidecarBinary())
    try {
      expect(
        await client.request({ type: 'user.message', id: 1, sessionId: 's', text: 'hi' }, (m) => m.type === 'error' && m.replyTo === 1)
      ).toMatchObject({ code: 'session_required' })

      const sessionStart = (id: number, patch: Record<string, unknown>) =>
        client.request(
          {
            type: 'session.start',
            id,
            sessionId: 's',
            projectRoot: tmpdir(),
            backend: { kind: 'custom', baseURL: 'http://127.0.0.1:1/v1' },
            model: { id: 'm' },
            permission: 'build',
            ...patch
          } as Parameters<SidecarClient['request']>[0],
          (m) => m.type === 'error' && m.replyTo === id
        )

      expect(await sessionStart(2, { projectRoot: 'relative/path' })).toMatchObject({ code: 'bad_request' })
      expect(await sessionStart(3, { projectRoot: join(tmpdir(), 'vibecode2-does-not-exist-0000') })).toMatchObject({
        code: 'bad_request'
      })
      // Named local backends are wired (Phase 5); a baseURL, when given, must still be http(s).
      expect(await sessionStart(4, { backend: { kind: 'ollama', baseURL: 'ftp://127.0.0.1:11434/v1' } })).toMatchObject({ code: 'bad_request' })
      expect(await sessionStart(5, { backend: { kind: 'custom' } })).toMatchObject({ code: 'bad_request' })
      expect(await sessionStart(6, { model: { id: '   ' } })).toMatchObject({ code: 'bad_request' })

      // None of the rejected starts opened a session; the process still answers.
      const ready = await client.request(
        { type: 'hello', id: 7, client: 'tests', clientVersion: '0.0.1', protocolVersion: 0 },
        (m) => m.type === 'ready' && m.replyTo === 7
      )
      expect(ready.type).toBe('ready')
    } finally {
      await client.close()
    }
  })

  it('applies mode.set/model.set to the next turn and rejects unknown pending ids', async () => {
    const scenario = await startScenario([])
    try {
      const { client } = scenario
      expect(
        await client.request({ type: 'mode.set', id: 3, sessionId: SESSION, permission: 'edit', effort: 'high' }, (m) => m.type === 'ack' && m.replyTo === 3)
      ).toMatchObject({ type: 'ack' })
      expect(
        await client.request({ type: 'mode.set', id: 4, sessionId: SESSION }, (m) => m.type === 'error' && m.replyTo === 4)
      ).toMatchObject({ code: 'bad_request' })
      expect(
        await client.request({ type: 'mode.set', id: 5, sessionId: 'other', permission: 'plan' }, (m) => m.type === 'error' && m.replyTo === 5)
      ).toMatchObject({ code: 'session_mismatch' })
      expect(
        await client.request(
          { type: 'model.set', id: 6, sessionId: SESSION, model: { id: 'mock-model', contextLength: 4096 } },
          (m) => m.type === 'ack' && m.replyTo === 6
        )
      ).toMatchObject({ type: 'ack' })
      expect(
        await client.request(
          { type: 'model.set', id: 7, sessionId: SESSION, backend: { kind: 'lmStudio', baseURL: 'ftp://127.0.0.1:1234/v1' } },
          (m) => m.type === 'error' && m.replyTo === 7
        )
      ).toMatchObject({ code: 'bad_request' })
      expect(
        await client.request(
          { type: 'model.set', id: 71, sessionId: SESSION, backend: { kind: 'lmStudio' } },
          (m) => m.type === 'ack' && m.replyTo === 71
        )
      ).toMatchObject({ type: 'ack' })
      expect(
        await client.request({ type: 'cancel', id: 8, sessionId: SESSION }, (m) => m.type === 'error' && m.replyTo === 8)
      ).toMatchObject({ code: 'no_turn' })
      const random = '00000000-0000-4000-8000-000000000000'
      expect(
        await client.request(
          { type: 'approval.decision', id: 9, sessionId: SESSION, requestId: random, decision: 'once' },
          (m) => m.type === 'error' && m.replyTo === 9
        )
      ).toMatchObject({ code: 'invalid_state' })
      expect(
        await client.request(
          { type: 'question.answer', id: 10, sessionId: SESSION, requestId: 'not-a-uuid', answer: 'x' },
          (m) => m.type === 'error' && m.replyTo === 10
        )
      ).toMatchObject({ code: 'bad_request' })

      await closeSession(client, 11)
      // No turn ran, so no mock request was made.
      expect(scenario.mock.requests).toHaveLength(0)
    } finally {
      await scenario.finish()
    }
  })
})

describe('round-trip: TS client ↔ Swift sidecar ↔ mock backend', () => {
  const textTurnScript = (): MockReply[] => [
    {
      chunks: [
        { content: 'Hello ' },
        { content: 'from the mock model.' },
        { finish: 'stop' },
        { usage: { prompt: 42, completion: 7 } }
      ]
    }
  ]

  async function runTextTurn() {
    const scenario = await startScenario(textTurnScript())
    try {
      scenario.client.send({ type: 'user.message', id: 3, sessionId: SESSION, text: 'Say hello' })
      const accepted = await scenario.client.next((m) => m.type === 'turn.accepted' && m.replyTo === 3)
      expect(accepted.type).toBe('turn.accepted')
      const finished = await scenario.client.next((m) => m.type === 'turn.finished')
      expect(finished).toMatchObject({ type: 'turn.finished', reason: 'stop' })
      await closeSession(scenario.client, 4)
      return {
        events: normalizedEvents(scenario),
        transcript: [...scenario.client.transcript],
        requests: [...scenario.mock.requests]
      }
    } finally {
      await scenario.finish()
    }
  }

  it('runs a complete text turn and replays deterministically from a fixture', async () => {
    const first = await runTextTurn()
    const types = eventTypes(first.transcript)
    expect(types[0]).toBe('turn.started')
    expect(types).toContain('message.user')
    expect(types).toContain('iteration.started')
    expect(types).toContain('step.started')
    expect(types.filter((t) => t === 'text.delta')).toHaveLength(2)
    expect(types).toContain('message.assistant')
    expect(types).toContain('usage')
    expect(types[types.length - 1]).toBe('turn.finished')
    expect(first.transcript.find((m) => m.type === 'message.assistant')).toMatchObject({
      content: 'Hello from the mock model.'
    })

    const body = first.requests[0]?.body as {
      model: string
      stream: boolean
      messages: Array<{ role: string; content: string }>
    }
    expect(body.model).toBe('mock-model')
    expect(body.stream).toBe(true)
    expect(body.messages.some((m) => m.role === 'user' && m.content === 'Say hello')).toBe(true)

    expectFixture('text-turn', first.events)

    // Same script, fresh mock + sidecar process: the normalized event stream is identical.
    const second = await runTextTurn()
    expect(second.events).toEqual(first.events)
  })

  it('streams tool lifecycle for a tool call turn (list_directory)', async () => {
    const scenario = await startScenario([
      {
        chunks: [
          { toolCall: { id: 'call_list', name: 'list_directory', arguments: '{"path":"."}' } },
          { finish: 'tool_calls' },
          { usage: { prompt: 60, completion: 8 } }
        ]
      },
      {
        chunks: [
          { content: 'The folder contains hello.txt.' },
          { finish: 'stop' },
          { usage: { prompt: 80, completion: 9 } }
        ]
      }
    ])
    try {
      scenario.client.send({ type: 'user.message', id: 3, sessionId: SESSION, text: 'What is in this folder?' })
      await scenario.client.next((m) => m.type === 'turn.accepted' && m.replyTo === 3)
      const finished = await scenario.client.next((m) => m.type === 'turn.finished')
      expect(finished).toMatchObject({ reason: 'stop' })

      const types = eventTypes(scenario.client.transcript)
      expect(types).toContain('tool.started')
      expect(types).toContain('tool.finished')
      expect(types).toContain('tool.result')
      expect(scenario.client.transcript.find((m) => m.type === 'tool.started')).toMatchObject({
        name: 'list_directory'
      })
      const result = scenario.client.transcript.find((m) => m.type === 'tool.result')
      expect(result).toMatchObject({ invocation: { id: 'call_list', name: 'list_directory' }, result: { isError: false } })
      expect(JSON.stringify(result)).toContain('hello.txt')

      expect(scenario.mock.requests).toHaveLength(2)
      const secondBody = scenario.mock.requests[1]?.body as { messages: Array<{ role: string }> }
      expect(secondBody.messages.some((m) => m.role === 'tool')).toBe(true)

      await closeSession(scenario.client, 4)
      expectFixture('tool-turn', normalizedEvents(scenario))
    } finally {
      await scenario.finish()
    }
  })

  it('blocks on an approval request until approval.decision arrives', async () => {
    const scenario = await startScenario([
      {
        chunks: [
          // `touch` is neither read-only (auto-allowed) nor dangerous (always asked), so
          // in build mode it must go through the approval desk. `echo` would be auto-allowed.
          { toolCall: { id: 'call_shell', name: 'run_shell', arguments: '{"command":"touch SHOULD_NOT_RUN"}' } },
          { finish: 'tool_calls' }
        ]
      },
      { chunks: [{ content: 'Skipped the command.' }, { finish: 'stop' }] }
    ])
    try {
      const { client } = scenario
      client.send({ type: 'user.message', id: 3, sessionId: SESSION, text: 'Run echo' })
      await client.next((m) => m.type === 'turn.accepted' && m.replyTo === 3)

      const requested = await client.next((m) => m.type === 'approval.requested')
      const request = requested as Extract<ServerMessage, { type: 'approval.requested' }>
      expect(request.toolName).toBe('run_shell')
      expect(request.command).toContain('touch SHOULD_NOT_RUN')
      // Blocked: no tool events, no settlement, no second model request while waiting.
      expect(client.transcript.some((m) => m.type === 'approval.settled')).toBe(false)
      expect(scenario.mock.requests).toHaveLength(1)

      client.send({ type: 'approval.decision', id: 5, sessionId: SESSION, requestId: request.id, decision: 'deny' })
      const settled = await client.next((m) => m.type === 'approval.settled')
      expect(settled).toMatchObject({ id: request.id, decision: 'deny' })
      expect(await client.next((m) => m.type === 'ack' && m.replyTo === 5)).toMatchObject({ type: 'ack' })
      expect(await client.next((m) => m.type === 'turn.finished')).toMatchObject({ reason: 'stop' })

      const result = client.transcript.find((m) => m.type === 'tool.result')
      expect(result).toMatchObject({ invocation: { id: 'call_shell' }, result: { isError: true } })
      // Denied means the command never ran: the file `touch` would have created is absent.
      expect(existsSync(join(scenario.projectRoot, 'SHOULD_NOT_RUN'))).toBe(false)

      await closeSession(client, 6)
      expectFixture('approval-turn', normalizedEvents(scenario))
    } finally {
      await scenario.finish()
    }
  })

  it('suspends on ask_user until question.answer arrives with the emitted id', async () => {
    const scenario = await startScenario([
      {
        chunks: [
          {
            toolCall: {
              id: 'call_ask',
              name: 'ask_user',
              arguments: '{"question":"Which colour?","options":["Red","Blue"]}'
            }
          },
          { finish: 'tool_calls' }
        ]
      },
      { chunks: [{ content: 'Going with Blue.' }, { finish: 'stop' }] }
    ])
    try {
      const { client } = scenario
      client.send({ type: 'user.message', id: 3, sessionId: SESSION, text: 'Ask me something' })
      await client.next((m) => m.type === 'turn.accepted' && m.replyTo === 3)

      const asked = await client.next((m) => m.type === 'question.asked')
      const question = asked as Extract<ServerMessage, { type: 'question.asked' }>
      expect(question).toMatchObject({ question: 'Which colour?', options: ['Red', 'Blue'] })
      expect(scenario.mock.requests).toHaveLength(1)

      client.send({ type: 'question.answer', id: 5, sessionId: SESSION, requestId: question.id, answer: 'Blue' })
      expect(await client.next((m) => m.type === 'ack' && m.replyTo === 5)).toMatchObject({ type: 'ack' })
      expect(await client.next((m) => m.type === 'turn.finished')).toMatchObject({ reason: 'stop' })

      const result = client.transcript.find((m) => m.type === 'tool.result')
      expect(result).toMatchObject({ invocation: { id: 'call_ask' }, result: { isError: false } })
      expect(JSON.stringify(result)).toContain('Blue')

      await closeSession(client, 6)
      expectFixture('question-turn', normalizedEvents(scenario))
    } finally {
      await scenario.finish()
    }
  })

  it('cancels a streaming turn, ends it as cancelled, and accepts the next turn', async () => {
    const scenario = await startScenario([
      { holdOpen: true, chunks: [{ content: 'Partial thought…' }] },
      { chunks: [{ content: 'Back online.' }, { finish: 'stop' }] }
    ])
    try {
      const { client } = scenario
      client.send({ type: 'user.message', id: 3, sessionId: SESSION, text: 'Think forever' })
      await client.next((m) => m.type === 'turn.accepted' && m.replyTo === 3)
      await client.next((m) => m.type === 'text.delta')

      // A second turn is refused while the first is still running.
      client.send({ type: 'user.message', id: 4, sessionId: SESSION, text: 'Again?' })
      expect(await client.next((m) => m.type === 'error' && m.replyTo === 4)).toMatchObject({ code: 'turn_active' })

      client.send({ type: 'cancel', id: 5, sessionId: SESSION })
      expect(await client.next((m) => m.type === 'turn.finished')).toMatchObject({ reason: 'cancelled' })
      expect(await client.next((m) => m.type === 'ack' && m.replyTo === 5)).toMatchObject({ type: 'ack' })

      client.send({ type: 'user.message', id: 6, sessionId: SESSION, text: 'Are you there?' })
      await client.next((m) => m.type === 'turn.accepted' && m.replyTo === 6)
      expect(await client.next((m) => m.type === 'turn.finished')).toMatchObject({ reason: 'stop' })

      await closeSession(client, 7)
      expectFixture('cancel-turn', normalizedEvents(scenario))
    } finally {
      await scenario.finish()
    }
  })

  it('reports an upstream failure as turn.error + turn.finished and keeps the session usable', async () => {
    const scenario = await startScenario([
      { status: 400, body: '{"error":{"message":"mock upstream said no"}}' },
      { chunks: [{ content: 'Recovered.' }, { finish: 'stop' }] }
    ])
    try {
      const { client } = scenario
      client.send({ type: 'user.message', id: 3, sessionId: SESSION, text: 'Trigger an error' })
      await client.next((m) => m.type === 'turn.accepted' && m.replyTo === 3)
      const finished = await client.next((m) => m.type === 'turn.finished')
      expect(finished.type).toBe('turn.finished')
      expect((finished as { reason: string }).reason).toMatch(/^error: /)
      const errorEvent = client.transcript.find((m) => m.type === 'turn.error')
      expect(errorEvent).toMatchObject({ type: 'turn.error' })
      expect((errorEvent as { description: string }).description).toContain('400')

      client.send({ type: 'user.message', id: 4, sessionId: SESSION, text: 'Try again' })
      await client.next((m) => m.type === 'turn.accepted' && m.replyTo === 4)
      expect(await client.next((m) => m.type === 'turn.finished')).toMatchObject({ reason: 'stop' })

      await closeSession(client, 5)
      expectFixture('error-turn', normalizedEvents(scenario))
    } finally {
      await scenario.finish()
    }
  })

})

/* ── Phase 7: approvals and safety ───────────────────────────────────────────────── */

function permissionsFile(root: string): string {
  return readFileSync(join(root, '.vibecoder', 'permissions.json'), 'utf8')
}

function shellScript(command: string, finalText: string): MockReply[] {
  return [
    {
      chunks: [{ toolCall: { id: 'call_shell', name: 'run_shell', arguments: JSON.stringify({ command }) } }, { finish: 'tool_calls' }]
    },
    { chunks: [{ content: finalText }, { finish: 'stop' }] }
  ]
}

describe('sidecar approvals and safety', () => {
  it('lets an approved shell command run once the desk allows it', async () => {
    const scenario = await startScenario(shellScript('touch ALLOWED_NOW', 'Ran it.'), 'build')
    try {
      const { client } = scenario
      client.send({ type: 'user.message', id: 3, sessionId: SESSION, text: 'Touch a file' })
      await client.next((m) => m.type === 'turn.accepted' && m.replyTo === 3)
      const requested = await client.next((m) => m.type === 'approval.requested')
      const request = requested as Extract<ServerMessage, { type: 'approval.requested' }>

      client.send({ type: 'approval.decision', id: 5, sessionId: SESSION, requestId: request.id, decision: 'once' })
      expect(await client.next((m) => m.type === 'approval.settled')).toMatchObject({ id: request.id, decision: 'once' })
      expect(await client.next((m) => m.type === 'turn.finished')).toMatchObject({ reason: 'stop' })

      const result = client.transcript.find((m) => m.type === 'tool.result')
      expect(result).toMatchObject({ invocation: { id: 'call_shell' }, result: { isError: false } })
      expect(existsSync(join(scenario.projectRoot, 'ALLOWED_NOW'))).toBe(true)
      await closeSession(client, 6)
    } finally {
      await scenario.finish()
    }
  })

  it('writes session rules into the project and honours a deny rule without asking', async () => {
    const scenario = await startScenario(shellScript('touch RULE_BLOCKED', 'Blocked.'), 'build', [
      { kind: 'deny', tool: 'run_shell', commandContains: 'RULE_BLOCKED' }
    ])
    try {
      const { client } = scenario
      const written = JSON.parse(permissionsFile(scenario.projectRoot)) as {
        version: number
        rules: Array<{ kind: string; tool?: string; commandContains?: string; source?: string }>
      }
      expect(written.version).toBe(1)
      expect(written.rules).toEqual([{ kind: 'deny', tool: 'run_shell', commandContains: 'RULE_BLOCKED', source: 'vibecode2' }])

      client.send({ type: 'user.message', id: 3, sessionId: SESSION, text: 'Try the blocked command' })
      await client.next((m) => m.type === 'turn.accepted' && m.replyTo === 3)
      expect(await client.next((m) => m.type === 'turn.finished')).toMatchObject({ reason: 'stop' })
      // A deny rule refuses at dispatch: the desk is never consulted.
      expect(client.transcript.some((m) => m.type === 'approval.requested')).toBe(false)
      const result = client.transcript.find((m) => m.type === 'tool.result')
      expect(result).toMatchObject({ result: { isError: true } })
      expect(JSON.stringify(result)).toContain('Denied by rule')
      expect(existsSync(join(scenario.projectRoot, 'RULE_BLOCKED'))).toBe(false)
      await closeSession(client, 4)
    } finally {
      await scenario.finish()
    }
  })

  it('applies permissions.set mid-session so the next call is refused by rule', async () => {
    const scenario = await startScenario(shellScript('touch SET_BLOCKED', 'Blocked.'), 'build')
    try {
      const { client } = scenario
      client.send({
        type: 'permissions.set',
        id: 3,
        sessionId: SESSION,
        rules: [{ kind: 'deny', tool: 'run_shell', ruleContent: 'touch' }]
      })
      expect(await client.next((m) => m.type === 'ack' && m.replyTo === 3)).toMatchObject({ type: 'ack' })
      expect(permissionsFile(scenario.projectRoot)).toContain('touch')

      client.send({ type: 'user.message', id: 4, sessionId: SESSION, text: 'Touch it' })
      await client.next((m) => m.type === 'turn.accepted' && m.replyTo === 4)
      expect(await client.next((m) => m.type === 'turn.finished')).toMatchObject({ reason: 'stop' })
      expect(client.transcript.some((m) => m.type === 'approval.requested')).toBe(false)
      expect(JSON.stringify(client.transcript.find((m) => m.type === 'tool.result'))).toContain('Denied by rule')
      expect(existsSync(join(scenario.projectRoot, 'SET_BLOCKED'))).toBe(false)
      await closeSession(client, 5)
    } finally {
      await scenario.finish()
    }
  })

  it('refuses a mutating command in plan mode at dispatch, without an approval', async () => {
    const script = [...shellScript('touch PLAN_SHOULD_NOT_RUN', 'Plan only.'), { chunks: [{ content: 'Listing instead.' }, { finish: 'stop' }] }]
    const scenario = await startScenario(script, 'plan')
    try {
      const { client } = scenario
      client.send({ type: 'user.message', id: 3, sessionId: SESSION, text: 'Create a file' })
      await client.next((m) => m.type === 'turn.accepted' && m.replyTo === 3)
      expect(await client.next((m) => m.type === 'turn.finished')).toMatchObject({ reason: 'stop' })
      expect(client.transcript.filter((m) => m.type === 'approval.requested')).toHaveLength(0)
      const result = client.transcript.find((m) => m.type === 'tool.result')
      expect(result).toMatchObject({ result: { isError: true } })
      expect(JSON.stringify(result)).toContain('Plan mode')
      expect(existsSync(join(scenario.projectRoot, 'PLAN_SHOULD_NOT_RUN'))).toBe(false)

      // The session survives its refusal and takes the next turn.
      client.send({ type: 'user.message', id: 4, sessionId: SESSION, text: 'Read the file list instead' })
      await client.next((m) => m.type === 'turn.accepted' && m.replyTo === 4)
      expect(await client.next((m) => m.type === 'turn.finished')).toMatchObject({ reason: 'stop' })
      await closeSession(client, 5)
    } finally {
      await scenario.finish()
    }
  })

  it('holds a build-mode patch for the desk and applies it after acceptAll', async () => {
    const script: MockReply[] = [
      {
        chunks: [
          {
            toolCall: {
              id: 'call_write',
              name: 'write_file',
              arguments: JSON.stringify({ path: 'patched.txt', content: 'written after approval\n' })
            }
          },
          { finish: 'tool_calls' }
        ]
      },
      // AgentCore asks for verification after a mutation: read the file back, then answer.
      {
        chunks: [
          { toolCall: { id: 'call_read', name: 'read_file', arguments: JSON.stringify({ path: 'patched.txt' }) } },
          { finish: 'tool_calls' }
        ]
      },
      { chunks: [{ content: 'Wrote the file.' }, { finish: 'stop' }] }
    ]
    const scenario = await startScenario(script, 'build')
    try {
      const { client } = scenario
      client.send({ type: 'user.message', id: 3, sessionId: SESSION, text: 'Write patched.txt' })
      await client.next((m) => m.type === 'turn.accepted' && m.replyTo === 3)
      const requested = await client.next((m) => m.type === 'patch.requested')
      const request = requested as Extract<ServerMessage, { type: 'patch.requested' }>
      expect(request.path).toContain('patched.txt')
      expect(request.diff).toContain('written after approval')
      // Blocked on the desk: nothing is on disk while the review is open.
      expect(existsSync(join(scenario.projectRoot, 'patched.txt'))).toBe(false)
      expect(scenario.mock.requests).toHaveLength(1)
      const accepted = client.transcript.filter((m) => m.type === 'turn.accepted')
      expect(accepted).toHaveLength(1)

      client.send({ type: 'patch.decision', id: 5, sessionId: SESSION, requestId: request.id, decision: 'acceptAll' })
      expect(await client.next((m) => m.type === 'patch.settled')).toMatchObject({ id: request.id, decision: 'acceptAll' })
      expect(await client.next((m) => m.type === 'turn.finished')).toMatchObject({ reason: 'stop' })
      expect(existsSync(join(scenario.projectRoot, 'patched.txt'))).toBe(true)
      await closeSession(client, 6)
    } finally {
      await scenario.finish()
    }
  })

  it('rejects a build-mode patch with the engine refusal and no files modified', async () => {
    const script: MockReply[] = [
      {
        chunks: [
          {
            toolCall: {
              id: 'call_write',
              name: 'write_file',
              arguments: JSON.stringify({ path: 'rejected.txt', content: 'never written\n' })
            }
          },
          { finish: 'tool_calls' }
        ]
      },
      {
        chunks: [
          { toolCall: { id: 'call_read', name: 'read_file', arguments: JSON.stringify({ path: 'rejected.txt' }) } },
          { finish: 'tool_calls' }
        ]
      },
      { chunks: [{ content: 'Left it alone.' }, { finish: 'stop' }] }
    ]
    const scenario = await startScenario(script, 'build')
    try {
      const { client } = scenario
      client.send({ type: 'user.message', id: 3, sessionId: SESSION, text: 'Write rejected.txt' })
      await client.next((m) => m.type === 'turn.accepted' && m.replyTo === 3)
      const requested = await client.next((m) => m.type === 'patch.requested')
      const request = requested as Extract<ServerMessage, { type: 'patch.requested' }>

      client.send({ type: 'patch.decision', id: 5, sessionId: SESSION, requestId: request.id, decision: 'rejectAll' })
      expect(await client.next((m) => m.type === 'patch.settled')).toMatchObject({ id: request.id, decision: 'rejectAll' })
      expect(await client.next((m) => m.type === 'turn.finished')).toMatchObject({ reason: 'stop' })
      const result = client.transcript.find((m) => m.type === 'tool.result')
      expect(result).toMatchObject({ result: { isError: true } })
      expect(JSON.stringify(result)).toContain('User rejected changes to')
      expect(existsSync(join(scenario.projectRoot, 'rejected.txt'))).toBe(false)
      await closeSession(client, 6)
    } finally {
      await scenario.finish()
    }
  })
})
