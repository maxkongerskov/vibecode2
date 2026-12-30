import { describe, expect, it } from 'vitest'
import protocolJson from '../protocol/v0/protocol.json'
import {
  encodeClientMessage,
  kindOf,
  NdjsonDecoder,
  parseClientLine,
  parseServerLine,
  PROTOCOL_SCHEMA,
  PROTOCOL_VERSION,
  ProtocolError,
  validateMessage,
  type ClientMessage
} from '@modules/protocol'

interface RawMessage {
  fields: Record<string, string>
}

interface RawSchema {
  enums: Record<string, string[]>
  records: Record<string, Record<string, string>>
  client: Record<string, RawMessage>
  replies: Record<string, RawMessage>
  events: Record<string, RawMessage>
}

interface EmbeddedSchema {
  enums: Record<string, readonly string[]>
  records: Record<string, Record<string, string>>
  client: Record<string, RawMessage>
  replies: Record<string, RawMessage>
  events: Record<string, RawMessage>
}

const raw = protocolJson as unknown as RawSchema & { protocolVersion: number }
const embedded = PROTOCOL_SCHEMA as unknown as EmbeddedSchema

function fieldsOf(group: Record<string, RawMessage>): Record<string, Record<string, string>> {
  return Object.fromEntries(Object.entries(group).map(([type, def]) => [type, def.fields]))
}

describe('protocol/v0 generated schema', () => {
  it('is the same contract as protocol/v0/protocol.json', () => {
    expect(PROTOCOL_VERSION).toBe(0)
    expect(embedded.enums).toEqual(raw.enums)
    expect(embedded.records).toEqual(raw.records)
    expect(fieldsOf(embedded.client)).toEqual(fieldsOf(raw.client))
    expect(fieldsOf(embedded.replies)).toEqual(fieldsOf(raw.replies))
    expect(fieldsOf(embedded.events)).toEqual(fieldsOf(raw.events))
  })

  it('classifies message kinds', () => {
    expect(kindOf({ type: 'hello' })).toBe('client')
    expect(kindOf({ type: 'ready' })).toBe('reply')
    expect(kindOf({ type: 'turn.finished' })).toBe('event')
    expect(kindOf({ type: 'nope' })).toBeUndefined()
  })
})

describe('validateMessage', () => {
  const hello = { type: 'hello', id: 1, client: 'tests', clientVersion: '0.0.1', protocolVersion: 0 }

  it('accepts well-formed client lines', () => {
    expect(validateMessage(hello)).toEqual([])
    expect(validateMessage({ type: 'user.message', sessionId: 's', text: 'hi' })).toEqual([])
    expect(
      validateMessage({
        type: 'user.message',
        sessionId: 's',
        text: 'expanded',
        displayText: 'inspect this',
        attachments: [{ kind: 'folder', name: 'Claude Desktop Demo', path: '/Users/me/Desktop/Demo' }]
      })
    ).toEqual([])
    expect(
      validateMessage({
        type: 'message.user',
        id: 'u1',
        content: 'inspect this',
        timestamp: '2026-12-30T10:00:00Z',
        attachments: [{ kind: 'folder', name: 'Claude Desktop Demo' }]
      })
    ).toEqual([])
  })

  it('accepts events with optional fields omitted', () => {
    expect(validateMessage({ type: 'step.finished', iteration: 2 })).toEqual([])
    expect(validateMessage({ type: 'approval.requested', id: 'r', toolName: 'run_shell', reason: 'x', detail: 'ls', permissionRequestAlreadyEvaluated: false })).toEqual([])
  })

  it('reports missing, unknown, null and mistyped fields', () => {
    const problems = validateMessage({ type: 'iterate' })
    expect(problems).toEqual(['line.type: unknown message type "iterate"'])

    expect(validateMessage({ type: 'user.message', sessionId: 's' })).toContain('user.message.text: missing')

    expect(validateMessage({ ...hello, extra: true })).toContain('hello.extra: unknown field')

    // Optional fields are omitted, never null (Swift Codable round-trip stays exact).
    expect(validateMessage({ type: 'step.finished', iteration: 1, summary: null })).toContain(
      'step.finished.summary: null is not allowed — omit optional fields instead'
    )

    expect(validateMessage({ ...hello, id: 1.5 })).toContain('hello.id: expected integer')
    expect(validateMessage({ ...hello, protocolVersion: '0' })).toContain('hello.protocolVersion: expected integer')
    expect(validateMessage({ type: 'mode.set', sessionId: 's', permission: 'turbo' })).toContain(
      `mode.set.permission: expected one of ${raw.enums.ExecutionMode.join(' | ')}`
    )
  })

  it('validates nested records and arrays', () => {
    const base = { type: 'session.start', sessionId: 's', projectRoot: '/tmp', backend: { kind: 'custom', baseURL: 'http://127.0.0.1:1/v1' }, model: { id: 'm' }, permission: 'build' }
    expect(validateMessage(base)).toEqual([])
    expect(validateMessage({ ...base, backend: { kind: 'custom' } })).toEqual([])
    expect(validateMessage({ ...base, model: { id: 'm', contextLength: 'big' } })).toEqual([
      'session.start.model.contextLength: expected integer'
    ])
    expect(validateMessage({ ...base, backend: { kind: 'cloud' } })).toContain(
      `session.start.backend.kind: expected one of ${raw.enums.BackendKind.join(' | ')}`
    )
    expect(validateMessage({ type: 'question.asked', id: 'q', question: 'Pick', options: ['a', 2] })).toEqual([
      'question.asked.options[1]: expected string'
    ])
  })
})

describe('line codecs', () => {
  it('parses server lines and refuses client lines on the server stream', () => {
    const ready = parseServerLine('{"type":"ready","replyTo":1,"protocolVersion":0,"sidecarVersion":"0.0.1","engine":"AgentCore","engineRevision":"abc"}')
    expect(ready.type).toBe('ready')
    expect(() => parseServerLine('{"type":"hello","id":1,"client":"t","clientVersion":"0.0.1","protocolVersion":0}')).toThrow(ProtocolError)
    expect(() => parseServerLine('not json')).toThrow(/invalid JSON/)
  })

  it('parses client lines and refuses server lines on the client stream', () => {
    const message = parseClientLine('{"type":"cancel","sessionId":"s"}')
    expect(message).toEqual({ type: 'cancel', sessionId: 's' })
    expect(() => parseClientLine('{"type":"turn.finished","reason":"stop"}')).toThrow(/server message arrived on the client stream/)
  })

  it('carries structured problems on ProtocolError', () => {
    try {
      parseServerLine('{"type":"turn.finished"}')
      throw new Error('expected parseServerLine to throw')
    } catch (error) {
      expect(error).toBeInstanceOf(ProtocolError)
      expect((error as ProtocolError).problems).toEqual(['turn.finished.reason: missing'])
    }
  })

  it('encodeClientMessage validates then appends exactly one newline', () => {
    const line = encodeClientMessage({ type: 'mode.set', id: 7, sessionId: 's', effort: 'high' })
    expect(line.endsWith('\n')).toBe(true)
    expect(line.indexOf('\n')).toBe(line.length - 1)
    expect(JSON.parse(line)).toEqual({ type: 'mode.set', id: 7, sessionId: 's', effort: 'high' })
    const invalid = { type: 'mode.set', id: 8, sessionId: 's', permission: 'turbo' } as unknown as ClientMessage
    expect(() => encodeClientMessage(invalid)).toThrow(ProtocolError)
  })
})

describe('NdjsonDecoder', () => {
  it('reassembles lines across chunk boundaries and strips CRLF / blank lines', () => {
    const decoder = new NdjsonDecoder()
    expect(decoder.push('{"type":"ack","rep')).toEqual([])
    expect(decoder.push('lyTo":1}\r\n\n{"type":"turn.finished","reason":"stop"}\n{"type":"info"')).toEqual([
      '{"type":"ack","replyTo":1}',
      '{"type":"turn.finished","reason":"stop"}'
    ])
    expect(decoder.push(',"message":"x"}\n')).toEqual(['{"type":"info","message":"x"}'])
    expect(decoder.flush()).toBe('')
  })

  it('returns an unterminated tail from flush', () => {
    const decoder = new NdjsonDecoder()
    expect(decoder.push('{"type":"ack"')).toEqual([])
    expect(decoder.flush()).toBe('{"type":"ack"')
  })
})
