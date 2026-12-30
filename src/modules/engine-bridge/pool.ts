// EngineSessionPool — one sidecar process per open chat, keyed by a chat key supplied by
// the renderer. Each chat keeps its own engine session, model, cwd and event stream, so
// opening chat B no longer closes chat A's running turn or folds B's tokens into A.
import type { BackendKind, ServerMessage } from '@modules/protocol'
import {
  EngineHost,
  type EngineCommand,
  type EngineCommandResult,
  type EngineStartInput,
  type EngineStartResult
} from './host'
import { probeModelsCached, type ModelsProbe } from './models'
import { createSandboxRuntime, type SandboxRuntime, type SandboxRuntimeOptions } from './sandbox'

export interface EngineSessionPoolOptions {
  binaryPath: string
  clientName?: string
  clientVersion: string
  /** How many sidecars may stay alive at once (LRU evicts the oldest idle one). */
  maxSessions?: number
  /** Sandboxed spawn configuration. Tests can inject a no-op runtime factory. */
  sandbox?: SandboxRuntimeOptions
  sandboxRuntimeFactory?: (chatKey: string) => SandboxRuntime
  /** Live sandbox switch (false launches new sidecars without Seatbelt). */
  sandboxEnabled?: () => boolean
  onEvent(chatKey: string, message: ServerMessage): void
  onExit(chatKey: string, info: { code: number | null; signal: string | null; stderr: string; reason?: string }): void
}

export interface EngineSessionPoolStats {
  sessions: number
  keys: string[]
}

/** Smallest chat key the renderer may use; `default` covers legacy calls without one. */
export const DEFAULT_CHAT_KEY = 'default'
const DEFAULT_MAX_SESSIONS = 6

export class EngineSessionPool {
  private readonly hosts = new Map<string, EngineHost>()
  private readonly lastUsed = new Map<string, number>()
  private readonly sandboxes = new Map<string, SandboxRuntime>()
  private readonly maxSessions: number
  private clock = 0

  constructor(private readonly options: EngineSessionPoolOptions) {
    this.maxSessions = Math.max(1, options.maxSessions ?? DEFAULT_MAX_SESSIONS)
  }

  keys(): string[] {
    return [...this.hosts.keys()]
  }

  stats(): EngineSessionPoolStats {
    return { sessions: this.hosts.size, keys: this.keys() }
  }

  has(chatKey: string): boolean {
    return this.hosts.has(chatKey)
  }

  private touch(chatKey: string): void {
    this.clock += 1
    this.lastUsed.set(chatKey, this.clock)
  }

  private hostFor(chatKey: string): EngineHost | null {
    const existing = this.hosts.get(chatKey)
    if (existing) {
      this.touch(chatKey)
      return existing
    }
    this.evictFor(chatKey)
    if (this.hosts.size >= this.maxSessions) return null
    const sandbox = this.options.sandboxRuntimeFactory
      ? this.options.sandboxRuntimeFactory(chatKey)
      : undefined
    if (sandbox) this.sandboxes.set(chatKey, sandbox)
    const host = new EngineHost({
      binaryPath: this.options.binaryPath,
      ...(this.options.clientName ? { clientName: this.options.clientName } : {}),
      clientVersion: this.options.clientVersion,
      ...(this.options.sandbox ? { sandbox: this.options.sandbox } : {}),
      ...(sandbox ? { sandboxRuntime: sandbox } : {}),
      ...(this.options.sandboxEnabled ? { sandboxEnabled: this.options.sandboxEnabled } : {}),
      onEvent: (message) => this.options.onEvent(chatKey, message),
      onExit: (info) => {
        if (this.hosts.get(chatKey) !== host) return
        this.hosts.delete(chatKey)
        this.lastUsed.delete(chatKey)
        this.disposeSandbox(chatKey)
        this.options.onExit(chatKey, info)
      }
    })
    this.hosts.set(chatKey, host)
    this.touch(chatKey)
    return host
  }

  private disposeSandbox(chatKey: string): void {
    const sandbox = this.sandboxes.get(chatKey)
    if (sandbox) {
      this.sandboxes.delete(chatKey)
      sandbox.dispose()
    }
  }

  /** Keep the pool bounded: retire the least-recently-used chat when adding a new key. */
  private evictFor(incoming: string): void {
    while (this.hosts.size >= this.maxSessions) {
      let victim: string | null = null
      let oldest = Infinity
      for (const key of this.hosts.keys()) {
        if (key === incoming || !this.hosts.get(key)?.idle) continue
        const used = this.lastUsed.get(key) ?? 0
        if (used < oldest) {
          oldest = used
          victim = key
        }
      }
      if (!victim) break
      const host = this.hosts.get(victim)
      const connected = host?.hasSession
      this.hosts.delete(victim)
      this.lastUsed.delete(victim)
      host?.dispose()
      this.disposeSandbox(victim)
      if (connected) this.options.onExit(victim, { code: null, signal: null, stderr: '', reason: 'Idle session released' })
    }
  }

  start(chatKey: string, input: EngineStartInput): Promise<EngineStartResult> {
    const host = this.hostFor(chatKey)
    if (!host) return Promise.resolve({ ok: false, code: 'busy', message: 'All open chats are busy. Reconnect when a turn finishes.' })
    return host.start({ ...input, chatKey })
  }

  interruptForTest(): void {
    for (const host of this.hosts.values()) host.interruptForTest()
  }

  command(chatKey: string, command: EngineCommand): Promise<EngineCommandResult> {
    const host = this.hosts.get(chatKey)
    if (!host) return Promise.resolve({ ok: false, code: 'transport', message: 'No session is open' })
    this.touch(chatKey)
    return host.command(command)
  }

  /** Close and forget one chat's sidecar. Unknown keys are a no-op. */
  async close(chatKey: string): Promise<void> {
    const host = this.hosts.get(chatKey)
    const sandbox = this.sandboxes.get(chatKey)
    this.hosts.delete(chatKey)
    this.lastUsed.delete(chatKey)
    this.sandboxes.delete(chatKey)
    if (host) {
      await host.command({ type: 'close' }).catch(() => undefined)
      host.dispose()
    }
    // A reconnect may already have created a new sandbox under the same key.
    sandbox?.dispose()
  }

  probe(baseURL: string, options?: { apiKey?: string; kind?: BackendKind; refresh?: boolean }): Promise<ModelsProbe> {
    return probeModelsCached(baseURL, options)
  }

  dispose(): void {
    for (const host of this.hosts.values()) host.dispose()
    this.hosts.clear()
    this.lastUsed.clear()
    for (const sandbox of this.sandboxes.values()) sandbox.dispose()
    this.sandboxes.clear()
  }
}

export { createSandboxRuntime }
