// Spawns the real vibecode2-headless binary and speaks protocol/v0 to it over stdio:
// client lines go in as NDJSON, server lines come back validated through the same
// module the app uses.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  encodeClientMessage,
  NdjsonDecoder,
  parseServerLine,
  type ClientMessage,
  type ServerMessage
} from '@modules/protocol'

export const repoRoot = resolve(import.meta.dirname, '..', '..')

export function sidecarBinary(): string {
  const binary =
    process.env.VIBECODE2_SIDECAR_BIN ?? join(repoRoot, 'sidecar', '.build', 'debug', 'vibecode2-headless')
  if (!existsSync(binary)) {
    throw new Error(
      `sidecar binary not found at ${binary}\n` +
        `build it first: npm run sidecar:build (or set VIBECODE2_SIDECAR_BIN to an existing binary)`
    )
  }
  return binary
}

type Predicate = (message: ServerMessage) => boolean

interface Waiter {
  predicate: Predicate
  resolve: (message: ServerMessage) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

export class SidecarClient {
  /** Every server line received so far, in order, validated. */
  readonly transcript: ServerMessage[] = []
  private readonly child: ChildProcess
  private readonly decoder = new NdjsonDecoder()
  private readonly queue: ServerMessage[] = []
  private readonly waiters: Waiter[] = []
  private stderrText = ''
  private failure: Error | undefined
  private readonly exitPromise: Promise<number | null>

  constructor(binaryPath: string = sidecarBinary(), env?: Record<string, string>) {
    this.child = spawn(binaryPath, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(env ? { env: { ...process.env, ...env } } : {})
    })
    this.child.stdout!.setEncoding('utf8')
    this.child.stderr!.setEncoding('utf8')
    this.child.stdout!.on('data', (chunk: string) => {
      for (const line of this.decoder.push(chunk)) {
        try {
          this.onLine(parseServerLine(line))
        } catch (error) {
          this.fail(error instanceof Error ? error : new Error(String(error)))
        }
      }
    })
    this.child.stderr!.on('data', (chunk: string) => {
      this.stderrText += chunk
    })
    this.child.on('error', (error) => this.fail(error))
    this.exitPromise = new Promise((resolveExit) => {
      this.child.on('exit', (code, signal) => {
        if (code !== 0 && code !== null) {
          this.fail(new Error(`sidecar exited with code ${code} (signal ${signal})\n${this.stderrText}`), false)
        }
        resolveExit(code)
      })
    })
  }

  /** Everything the sidecar has written to stderr so far (diagnostics only). */
  get stderrLog(): string {
    return this.stderrText
  }

  send(message: ClientMessage): void {
    if (this.failure) throw this.failure
    this.child.stdin!.write(encodeClientMessage(message))
  }

  /** Write a raw line to stdin, bypassing validation (malformed-line tests only). */
  writeRaw(line: string): void {
    if (this.failure) throw this.failure
    this.child.stdin!.write(line)
  }

  /** First transcript message (buffered or future) matching `predicate`. */
  next(predicate: Predicate, timeoutMs = 20_000): Promise<ServerMessage> {
    const buffered = this.queue.findIndex(predicate)
    if (buffered !== -1) return Promise.resolve(this.queue.splice(buffered, 1)[0])
    if (this.failure) return Promise.reject(this.failure)
    return new Promise<ServerMessage>((resolveMessage, reject) => {
      const timer = setTimeout(() => {
        const index = this.waiters.findIndex((w) => w.timer === timer)
        if (index !== -1) this.waiters.splice(index, 1)
        reject(new Error(`timed out after ${timeoutMs}ms waiting for a server line\nstderr:\n${this.stderrText}`))
      }, timeoutMs)
      this.waiters.push({ predicate, resolve: resolveMessage, reject, timer })
    })
  }

  /** Send one request and wait for the reply matching `predicate`. */
  async request(message: ClientMessage, predicate: Predicate, timeoutMs = 20_000): Promise<ServerMessage> {
    this.send(message)
    return this.next(predicate, timeoutMs)
  }

  /** Close stdin and wait for the sidecar to exit (EOF ends its read loop). */
  async close(timeoutMs = 5_000): Promise<number | null> {
    this.child.stdin!.end()
    const code = await Promise.race([
      this.exitPromise,
      new Promise<'timeout'>((resolveTimeout) => setTimeout(() => resolveTimeout('timeout'), timeoutMs))
    ])
    if (code === 'timeout') {
      this.child.kill('SIGKILL')
      throw new Error(`sidecar did not exit after stdin closed\nstderr:\n${this.stderrText}`)
    }
    return code
  }

  kill(): void {
    this.child.kill('SIGKILL')
  }

  private onLine(message: ServerMessage): void {
    this.transcript.push(message)
    const index = this.waiters.findIndex((w) => w.predicate(message))
    if (index === -1) {
      this.queue.push(message)
      return
    }
    const [waiter] = this.waiters.splice(index, 1)
    clearTimeout(waiter.timer)
    waiter.resolve(message)
  }

  private fail(error: Error, rejectWaiters = true): void {
    if (this.failure && !rejectWaiters) return
    this.failure = error
    if (!rejectWaiters) return
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timer)
      waiter.reject(error)
    }
  }
}

/** A throwaway project directory for session.start's projectRoot. */
export function makeProject(): { root: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), 'vibecode2-test-'))
  const hello = join(root, 'hello.txt')
  writeFileSync(hello, 'hello from the fixture project\n')
  // list_directory reports mtimes; pin them so recorded fixtures replay byte-for-byte.
  const fixedTime = new Date('2026-01-01T00:00:00Z')
  utimesSync(hello, fixedTime, fixedTime)
  return {
    root,
    cleanup: () => rmSync(root, { recursive: true, force: true })
  }
}

const UUID_PATTERN = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g

/**
 * Replace every volatile value (UUIDs in order of first appearance, timestamps,
 * durations, plus caller-named substrings such as the temp project path) with stable
 * placeholders, so a recorded transcript replays byte-for-byte.
 */
export function normalizeTranscript(messages: ServerMessage[], substitutions: string[] = []): unknown[] {
  const uuids = new Map<string, string>()
  const placeholderFor = (raw: string): string => {
    const key = raw.toLowerCase()
    let placeholder = uuids.get(key)
    if (!placeholder) {
      placeholder = `<uuid:${uuids.size + 1}>`
      uuids.set(key, placeholder)
    }
    return placeholder
  }
  const scrub = (value: unknown): unknown => {
    if (typeof value === 'string') {
      let text = value.replace(UUID_PATTERN, placeholderFor)
      for (const [index, substitution] of substitutions.entries()) {
        text = text.split(substitution).join(`<sub:${index + 1}>`)
      }
      return text
    }
    if (Array.isArray(value)) return value.map(scrub)
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
        if (key === 'timestamp') out[key] = '<timestamp>'
        else if (key === 'workDurationSeconds' || key === 'thinkingDurationSeconds') out[key] = '<duration>'
        else out[key] = scrub(inner)
      }
      return out
    }
    return value
  }
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical)
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const key of Object.keys(value as Record<string, unknown>).sort()) {
        out[key] = canonical((value as Record<string, unknown>)[key])
      }
      return out
    }
    return value
  }
  return messages.map((message) => {
    const clean = scrub(message)
    // session.history carries the engine's ChatMessage JSON: scrub the nested ids/timestamps
    // too, so its bytes are as deterministic as the envelope around it.
    if (clean && typeof clean === 'object' && (clean as { type?: unknown }).type === 'session.history') {
      const hist = clean as { messages?: unknown }
      if (typeof hist.messages === 'string') {
        try {
          hist.messages = JSON.stringify(canonical(scrub(JSON.parse(hist.messages) as unknown)))
        } catch {
          // leave an unparseable payload as-is so a test can report it
        }
      }
    }
    return clean
  })
}

export function fixturePath(name: string): string {
  return join(repoRoot, 'fixtures', 'transcripts', `${name}.jsonl`)
}

export function serializedTranscript(normalized: unknown[]): string {
  return `${normalized.map((message) => JSON.stringify(message)).join('\n')}\n`
}

/**
 * Record (when VIBECODE2_UPDATE_FIXTURES=1) or compare (default) a normalized transcript
 * against fixtures/transcripts/<name>.jsonl.
 */
export function expectFixture(name: string, normalized: unknown[]): void {
  const file = fixturePath(name)
  const text = serializedTranscript(normalized)
  if (process.env.VIBECODE2_UPDATE_FIXTURES === '1') {
    mkdirSync(join(repoRoot, 'fixtures', 'transcripts'), { recursive: true })
    writeFileSync(file, text)
    return
  }
  let expected: string
  try {
    expected = readFileSync(file, 'utf8')
  } catch {
    throw new Error(`missing fixture ${file} — record it with VIBECODE2_UPDATE_FIXTURES=1 npm test`)
  }
  if (text !== expected) {
    throw new Error(
      `fixture ${name} drifted from the live transcript.\n` +
        `If the change is intended, re-record with: VIBECODE2_UPDATE_FIXTURES=1 npm test`
    )
  }
}
