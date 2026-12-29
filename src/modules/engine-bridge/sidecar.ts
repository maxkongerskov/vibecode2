// One vibecode2-headless child process speaking protocol/v0 over NDJSON stdio.
// Requests carry a numeric id and resolve on the reply with the same replyTo; events
// are forwarded in order. All lines are validated through @modules/protocol.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import {
  encodeClientMessage,
  kindOf,
  NdjsonDecoder,
  parseServerLine,
  type ClientMessage,
  type ErrorReply,
  type ServerMessage
} from '@modules/protocol'

export interface SidecarChannelOptions {
  binaryPath: string
  /** Optional argv/env for a sandboxed spawn (Seatbelt executable + profile). */
  executable?: string
  args?: string[]
  env?: NodeJS.ProcessEnv
  clientName: string
  clientVersion: string
  /** Every event line (no replyTo) in arrival order. */
  onEvent(message: ServerMessage): void
  /** A reply whose replyTo matches no pending request (diagnostics). */
  onStrayReply?(message: ServerMessage): void
  /** Process exit or a fatal transport error. */
  onExit?(info: { code: number | null; signal: string | null; stderr: string; reason?: string }): void
}

export type RequestResult<T extends ServerMessage = ServerMessage> =
  | { ok: true; reply: T }
  | { ok: false; code: string; message: string }

interface Waiter {
  resolve(result: RequestResult): void
  timer: NodeJS.Timeout
}

const DEFAULT_TIMEOUT_MS = 15_000

export class SidecarChannel {
  private child: ChildProcessWithoutNullStreams | null = null
  private decoder = new NdjsonDecoder()
  private readonly waiters = new Map<number, Waiter>()
  private nextId = 1
  private stderrText = ''
  private exited = false
  private closed = false

  constructor(private readonly options: SidecarChannelOptions) {}

  get running(): boolean {
    return this.child !== null && !this.exited && !this.closed
  }

  get stderr(): string {
    return this.stderrText
  }

  /** Spawn the binary (no hello yet). Throws synchronously only for an immediate spawn error. */
  start(): void {
    if (this.running) return
    this.exited = false
    this.closed = false
    this.decoder = new NdjsonDecoder()
    this.stderrText = ''
    const child = spawn(this.options.executable || this.options.binaryPath, this.options.args ?? [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(this.options.env ? { env: this.options.env } : {})
    })
    this.child = child
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      for (const line of this.decoder.push(chunk)) this.handleLine(line)
    })
    child.stderr.on('data', (chunk: string) => {
      this.stderrText += chunk
    })
    child.on('error', (error) => {
      this.fail(`sidecar spawn failed: ${error.message}`)
    })
    child.on('exit', (code, signal) => {
      const wasClosed = this.closed
      this.exited = true
      this.child = null
      if (!wasClosed) {
        this.fail(`sidecar exited (code ${code ?? 'null'}, signal ${signal ?? 'null'})${this.stderrText ? `: ${this.stderrText.trim()}` : ''}`, false)
        this.options.onExit?.({ code, signal, stderr: this.stderrText })
      }
    })
  }

  /** hello → ready. */
  async hello(): Promise<RequestResult<Extract<ServerMessage, { type: 'ready' }>>> {
    const result = await this.request<Extract<ServerMessage, { type: 'ready' }>>((id) => ({
      type: 'hello',
      id,
      client: this.options.clientName,
      clientVersion: this.options.clientVersion,
      protocolVersion: 0
    }))
    if (result.ok && result.reply.type !== 'ready') {
      return { ok: false, code: 'protocol', message: `hello answered with ${result.reply.type}` }
    }
    return result
  }

  /** Send one request; resolves with the reply carrying the same replyTo, or the error reply. */
  request<T extends ServerMessage = ServerMessage>(
    build: (id: number) => ClientMessage,
    timeoutMs = DEFAULT_TIMEOUT_MS
  ): Promise<RequestResult<T>> {
    const timeout = timeoutMs
    const child = this.child
    if (!child || !this.running) {
      return Promise.resolve({ ok: false, code: 'transport', message: 'sidecar is not running' })
    }
    const id = this.nextId
    this.nextId += 1
    const message = build(id)
    return new Promise<RequestResult<T>>((resolveRequest) => {
      const timer = setTimeout(() => {
        this.waiters.delete(id)
        resolveRequest({ ok: false, code: 'timeout', message: `no reply to ${message.type} after ${timeout} ms` })
      }, timeout)
      this.waiters.set(id, { resolve: resolveRequest as (result: RequestResult) => void, timer })
      try {
        child.stdin.write(encodeClientMessage(message))
      } catch (error) {
        clearTimeout(timer)
        this.waiters.delete(id)
        resolveRequest({ ok: false, code: 'transport', message: `write failed: ${error instanceof Error ? error.message : String(error)}` })
      }
    })
  }

  /** Ask the sidecar to exit by closing stdin; waits briefly, then kills. */
  async close(timeoutMs = 1500): Promise<void> {
    const child = this.child
    this.closed = true
    if (!child) return
    try {
      child.stdin.end()
    } catch {
      // already closed
    }
    const exited = await Promise.race([
      new Promise<boolean>((resolveExit) => child.once('exit', () => resolveExit(true))),
      new Promise<false>((resolveTimeout) => setTimeout(() => resolveTimeout(false), timeoutMs))
    ])
    if (!exited) child.kill('SIGKILL')
    this.child = null
  }

  kill(): void {
    this.closed = true
    const child = this.child
    this.child = null
    if (child) child.kill('SIGKILL')
    this.rejectWaiters('transport', 'sidecar was closed')
  }

  private handleLine(line: string): void {
    let message: ServerMessage
    try {
      message = parseServerLine(line)
    } catch (error) {
      this.fail(`invalid server line: ${error instanceof Error ? error.message : String(error)}`)
      return
    }
    if (kindOf(message) === 'event') {
      this.options.onEvent(message)
      return
    }
    const replyTo = 'replyTo' in message ? message.replyTo : undefined
    if (typeof replyTo !== 'number') {
      this.options.onStrayReply?.(message)
      return
    }
    const waiter = this.waiters.get(replyTo)
    if (!waiter) {
      this.options.onStrayReply?.(message)
      return
    }
    this.waiters.delete(replyTo)
    clearTimeout(waiter.timer)
    if (message.type === 'error') {
      const error = message as ErrorReply
      waiter.resolve({ ok: false, code: error.code, message: error.message })
      return
    }
    waiter.resolve({ ok: true, reply: message })
  }

  private rejectWaiters(code: string, message: string): void {
    for (const [id, waiter] of this.waiters) {
      clearTimeout(waiter.timer)
      waiter.resolve({ ok: false, code, message })
      this.waiters.delete(id)
    }
  }

  private fail(reason: string, reject = true): void {
    if (reject) this.rejectWaiters('transport', reason)
    const child = this.child
    if (child) {
      this.closed = true
      this.child = null
      child.kill('SIGKILL')
      this.options.onExit?.({ code: null, signal: null, stderr: this.stderrText, reason })
    }
  }
}
