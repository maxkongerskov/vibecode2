// Runtime validation for protocol/v0 lines. The schema embedded in generated.ts is the
// same file both languages are generated from — validators, TS types and Swift structs
// cannot drift apart.
import {
  PROTOCOL_SCHEMA,
  type ClientMessage,
  type ServerMessage
} from './generated'

interface MessageDef {
  fields: Record<string, string>
}

interface SchemaLike {
  enums: Record<string, readonly string[]>
  records: Record<string, Record<string, string>>
  client: Record<string, MessageDef>
  replies: Record<string, MessageDef>
  events: Record<string, MessageDef>
}

const schema = PROTOCOL_SCHEMA as unknown as SchemaLike

export type MessageKind = 'client' | 'reply' | 'event'

const messageKinds = new Map<string, MessageKind>()
for (const type of Object.keys(schema.client)) messageKinds.set(type, 'client')
for (const type of Object.keys(schema.replies)) messageKinds.set(type, 'reply')
for (const type of Object.keys(schema.events)) messageKinds.set(type, 'event')

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fieldProblems(type: string, value: unknown, path: string): string[] {
  switch (type) {
    case 'string':
      return typeof value === 'string' ? [] : [`${path}: expected string`]
    case 'int':
      return typeof value === 'number' && Number.isInteger(value) ? [] : [`${path}: expected integer`]
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? [] : [`${path}: expected number`]
    case 'bool':
      return typeof value === 'boolean' ? [] : [`${path}: expected boolean`]
    default:
      break
  }
  if (type.startsWith('[') && type.endsWith(']')) {
    if (!Array.isArray(value)) return [`${path}: expected array`]
    const inner = type.slice(1, -1)
    return value.flatMap((item, index) => fieldProblems(inner, item, `${path}[${index}]`))
  }
  const enumValues = schema.enums[type]
  if (enumValues) {
    return typeof value === 'string' && enumValues.includes(value)
      ? []
      : [`${path}: expected one of ${enumValues.join(' | ')}`]
  }
  const record = schema.records[type]
  if (record) {
    if (!isPlainObject(value)) return [`${path}: expected ${type} object`]
    return recordProblems(record, value, path)
  }
  return [`${path}: schema references unknown type ${type}`]
}

function recordProblems(fields: Record<string, string>, value: Record<string, unknown>, path: string): string[] {
  const problems: string[] = []
  for (const [raw, type] of Object.entries(fields)) {
    const optional = raw.endsWith('?')
    const name = optional ? raw.slice(0, -1) : raw
    if (!(name in value) || value[name] === undefined) {
      if (!optional) problems.push(`${path}.${name}: missing`)
      continue
    }
    if (value[name] === null) {
      problems.push(`${path}.${name}: null is not allowed — omit optional fields instead`)
      continue
    }
    problems.push(...fieldProblems(type, value[name], `${path}.${name}`))
  }
  for (const name of Object.keys(value)) {
    if (!Object.keys(fields).some((raw) => raw.replace(/\?$/, '') === name)) {
      problems.push(`${path}.${name}: unknown field`)
    }
  }
  return problems
}

/** Every problem with `value` as a protocol/v0 line (empty = valid). */
export function validateMessage(value: unknown): string[] {
  if (!isPlainObject(value)) return ['line: expected a JSON object']
  const type = value.type
  if (typeof type !== 'string') return ['line.type: missing string']
  const kind = messageKinds.get(type)
  if (!kind) return [`line.type: unknown message type "${type}"`]

  const def = kind === 'client' ? schema.client[type] : kind === 'reply' ? schema.replies[type] : schema.events[type]
  const fields: Record<string, string> = { ...def.fields }
  if (kind === 'client') fields['id?'] = 'int'
  // `type` itself is the discriminator, not a payload field.
  const rest = Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'type'))
  return recordProblems(fields, rest, type)
}

export function kindOf(message: { type: string }): MessageKind | undefined {
  return messageKinds.get(message.type)
}

export class ProtocolError extends Error {
  readonly problems: string[]
  constructor(message: string, problems: string[] = []) {
    super(problems.length > 0 ? `${message}: ${problems.join('; ')}` : message)
    this.name = 'ProtocolError'
    this.problems = problems
  }
}

function parseLine<T>(line: string, expect: 'server' | 'client'): T {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch (error) {
    throw new ProtocolError(`invalid JSON: ${(error as Error).message}`)
  }
  const problems = validateMessage(value)
  if (problems.length > 0) throw new ProtocolError('protocol validation failed', problems)
  const typed = value as { type: string }
  const kind = kindOf(typed)!
  if (expect === 'server' && kind === 'client') {
    throw new ProtocolError(`client message arrived on the server stream: ${typed.type}`)
  }
  if (expect === 'client' && kind !== 'client') {
    throw new ProtocolError(`server message arrived on the client stream: ${typed.type}`)
  }
  return value as T
}

/** Parse and validate one line from the sidecar's stdout. Throws ProtocolError. */
export function parseServerLine(line: string): ServerMessage {
  return parseLine<ServerMessage>(line, 'server')
}

/** Parse and validate one line written to the sidecar's stdin. Throws ProtocolError. */
export function parseClientLine(line: string): ClientMessage {
  return parseLine<ClientMessage>(line, 'client')
}

/** Validate then encode one client line (NDJSON: one object + newline). */
export function encodeClientMessage(message: ClientMessage): string {
  const problems = validateMessage(message)
  if (problems.length > 0) throw new ProtocolError('refusing to send an invalid client message', problems)
  return `${JSON.stringify(message)}\n`
}

/** Splits a byte stream into NDJSON lines; callers parse each line with parseServerLine. */
export class NdjsonDecoder {
  private buffer = ''

  push(chunk: string): string[] {
    this.buffer += chunk
    const lines: string[] = []
    let newline = this.buffer.indexOf('\n')
    while (newline !== -1) {
      const line = this.buffer.slice(0, newline).replace(/\r$/, '')
      if (line.trim() !== '') lines.push(line)
      this.buffer = this.buffer.slice(newline + 1)
      newline = this.buffer.indexOf('\n')
    }
    return lines
  }

  /** Any unterminated trailing text (the protocol requires a trailing newline). */
  flush(): string {
    const rest = this.buffer.replace(/\r$/, '').trim()
    this.buffer = ''
    return rest
  }
}
