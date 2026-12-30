// IPC surface for the engine. The renderer reaches main only through these channels
// (exposed as `window.vibe.engine` in preload); every payload is validated here before
// it reaches the sidecar, and every protocol event is forwarded back in order, tagged
// with the chat key whose sidecar produced it.
import { resolve } from 'node:path'
import { ipcMain, type BrowserWindow } from 'electron'
import { isCloudBackendKind, type BackendKind, type EngineSettings, type MCPServerSpec } from '@modules/protocol'
import {
  DEFAULT_CHAT_KEY,
  EngineSessionPool,
  resolveSidecarBinary,
  sanitizeCommand,
  sanitizeStartInput,
  type EngineCommand
} from '@modules/engine-bridge'
import { prepareWorktreeDependencies } from '@modules/projects'
import type { ApiKeyStore } from './api-keys'

const resolveCheckoutPath = (path: string): string => resolve(path)

export type { ApiKeyStore }

export interface EngineIpcOptions {
  appPath: string
  clientVersion: string
  /** VibeCode2's store directory; the per-store engine home and Seatbelt profiles live under it. */
  storeDir: string
  getWindow(): BrowserWindow | null
  /** Diagnostics hook (Phase-5 smoke): every validated command before it reaches the sidecar. */
  onCommand?(command: EngineCommand): void
  /** Offline smoke runs can restrict discovery to their own loopback endpoint. */
  mockEndpoint?: () => string
  apiKeys?: ApiKeyStore
  /** Tests may cap/alter the pool; production uses the default bounded pool. */
  maxSessions?: number
  /** Live sandbox switch read from the workspace setting. */
  sandboxEnabled?: () => boolean
  /** Live cloud-provider opt-in, enforced here independently of the renderer picker. */
  allowCloudProviders?: () => boolean
  /** Main-stored MCP OAuth tokens injected into outbound MCP server headers. */
  mcpOAuth?: { authorizationHeader(serverId: string, url: string | undefined): Promise<string | null> }
}

export interface EngineIpc {
  dispose(): void
  /** Main-only fault injection for the isolated desktop recovery smoke. */
  interruptMockSessions?(): void
}

export function registerEngineIpc(options: EngineIpcOptions): EngineIpc {
  const send = (channel: string, payload: unknown): void => {
    const win = options.getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }

  const withMcpAuth = async (server: MCPServerSpec): Promise<MCPServerSpec> => {
    if (!options.mcpOAuth || server.transport === 'stdio') return server
    const header = await options.mcpOAuth.authorizationHeader(server.id, server.url)
    if (!header) return server
    const env = server.env ?? []
    if (env.some((pair) => pair.name.toLowerCase() === 'authorization')) return server
    return { ...server, env: [...env, { name: 'Authorization', value: header }] }
  }
  const withEngineAuth = async (engine: EngineSettings | undefined): Promise<EngineSettings | undefined> => {
    if (!engine?.mcp) return engine
    return { ...engine, mcp: await Promise.all(engine.mcp.map(withMcpAuth)) }
  }

  const trace = process.env.VIBECODE2_ENGINE_TRACE === '1'
  const pool = new EngineSessionPool({
    binaryPath: resolveSidecarBinary(options.appPath),
    clientVersion: options.clientVersion,
    ...(options.maxSessions !== undefined ? { maxSessions: options.maxSessions } : {}),
    // Desktop sessions use Seatbelt unless explicitly disabled for this session.
    sandbox: { storeDir: options.storeDir },
    ...(options.sandboxEnabled ? { sandboxEnabled: options.sandboxEnabled } : {}),
    onEvent: (chatKey, message) => {
      if (trace) {
        console.log(
          `[engine event ${new Date().toISOString()}] ${chatKey}`,
          JSON.stringify(message).slice(0, 300)
        )
      }
      send('engine:event', { chatKey, message })
    },
    onExit: (chatKey, info) => {
      chatBackendKinds.delete(chatKey)
      if (trace) {
        console.log(
          '[engine exit]',
          JSON.stringify({ chatKey, code: info.code, signal: info.signal, reason: info.reason, stderr: info.stderr.slice(-800) })
        )
      }
      send('engine:exit', {
        chatKey,
        code: info.code,
        signal: info.signal,
        ...(info.reason ? { reason: info.reason } : {})
      })
    }
  })

  // The key belongs to the backend kind, not to whoever is asking: main looks it up, so no surface
  // ever sees or chooses it.
  const keyFor = (kind: unknown): string | undefined =>
    !options.mockEndpoint && options.apiKeys && typeof kind === 'string' ? options.apiKeys.read(kind as BackendKind) : undefined

  const cloudDenied = (kind: unknown): boolean =>
    typeof kind === 'string' && isCloudBackendKind(kind as BackendKind) && !(options.allowCloudProviders?.() ?? false)
  const cloudDisabledMessage = 'Cloud providers are disabled in Settings'
  const chatBackendKinds = new Map<string, BackendKind>()

  const refuseCloud = (): { ok: false; code: 'unsupported_backend'; message: string } => ({
    ok: false,
    code: 'unsupported_backend',
    message: cloudDisabledMessage
  })

  ipcMain.handle('engine:probe', (_event, raw: unknown) => {
    // A bare URL still works for older callers; `{ baseURL, kind }` lets main add the key.
    const record = typeof raw === 'object' && raw !== null ? (raw as { baseURL?: unknown; kind?: unknown }) : null
    const baseURL = typeof raw === 'string' ? raw : typeof record?.baseURL === 'string' ? record.baseURL : ''
    if (!baseURL || baseURL.length > 400 || (options.mockEndpoint && baseURL !== options.mockEndpoint())) {
      return {
        ok: false,
        baseURL: '',
        models: [],
        latencyMs: 0,
        probedAt: Date.now(),
        error: 'Base URL must be an http(s) URL'
      }
    }
    const kind = typeof record?.kind === 'string' ? (record.kind as BackendKind) : undefined
    if (cloudDenied(kind)) {
      return {
        ok: false,
        baseURL,
        models: [],
        latencyMs: 0,
        probedAt: Date.now(),
        error: cloudDisabledMessage
      }
    }
    return pool.probe(baseURL, { apiKey: keyFor(record?.kind), ...(kind ? { kind } : {}) })
  })

  ipcMain.handle('engine:start', async (_event, raw: unknown) => {
    const input = sanitizeStartInput(raw)
    if (!input) return { ok: false, code: 'bad_request', message: 'invalid session.start input' }
    if (options.mockEndpoint && input.backend.baseURL !== options.mockEndpoint()) return refuseCloud()
    if (cloudDenied(input.backend.kind)) return refuseCloud()
    if (input.mainCheckout && resolveCheckoutPath(input.mainCheckout) !== resolveCheckoutPath(input.projectRoot)) {
      await prepareWorktreeDependencies(input.mainCheckout, input.projectRoot)
    }
    const apiKey = keyFor(input.backend.kind)
    const chatKey = input.chatKey ?? DEFAULT_CHAT_KEY
    const engine = await withEngineAuth(input.engine)
    const nextInput = { ...input, ...(engine ? { engine } : {}) }
    const result = await pool.start(chatKey, apiKey ? { ...nextInput, backend: { ...nextInput.backend, apiKey } } : nextInput)
    if (result.ok) chatBackendKinds.set(chatKey, input.backend.kind)
    return result
  })

  // Keys: set and clear only. The renderer's half of the bargain is the kinds that have one.
  ipcMain.handle('engine:set-key', (_event, rawKind: unknown, rawKey: unknown) => {
    if (options.mockEndpoint || !options.apiKeys || typeof rawKind !== 'string') return false
    if (rawKey !== null && typeof rawKey !== 'string') return false
    return options.apiKeys.set(rawKind as BackendKind, rawKey)
  })

  ipcMain.handle('engine:key-kinds', () => options.mockEndpoint ? [] : options.apiKeys?.kinds() ?? [])

  ipcMain.handle('engine:command', async (_event, raw: unknown) => {
    const command = sanitizeCommand(raw)
    if (!command) return { ok: false, code: 'bad_request', message: 'invalid engine command' }
    if (command.type === 'model.set' && command.backend &&
        (cloudDenied(command.backend.kind) || (options.mockEndpoint && command.backend.baseURL !== options.mockEndpoint()))) return refuseCloud()
    const chatKey = command.chatKey ?? DEFAULT_CHAT_KEY
    const activeKind = chatBackendKinds.get(chatKey)
    // Revoking cloud access applies to already-open chats as well: inference commands fail
    // closed until the chat switches to a local backend or cloud access is re-enabled.
    if (activeKind && cloudDenied(activeKind) &&
        (command.type === 'user.message' || command.type === 'user.steer' ||
          command.type === 'turn.resume' || command.type === 'context.compact' ||
          (command.type === 'model.set' && !command.backend))) {
      return refuseCloud()
    }
    if (command.type === 'turn.resume') {
      if (!activeKind || isCloudBackendKind(activeKind)) return refuseCloud()
      if (options.sandboxEnabled?.() === false) {
        return { ok: false, code: 'invalid_state', message: 'Recovery requires a sandboxed session.' }
      }
    }
    // The diagnostics hook records the validated protocol command itself, not the routing key.
    const bare = { ...command } as Record<string, unknown>
    delete bare.chatKey
    if (trace) {
      console.log(`[engine command ${new Date().toISOString()}] ${chatKey}`, JSON.stringify(bare).slice(0, 200))
    }
    options.onCommand?.(bare as unknown as EngineCommand)
    let wire = bare as unknown as EngineCommand
    if (wire.type === 'settings.update') {
      const engine = await withEngineAuth(wire.settings)
      if (engine) wire = { ...wire, settings: engine }
    }
    if (wire.type === 'model.set' && wire.backend) {
      // A mid-session backend switch gets the same main-injected key as session.start;
      // the renderer still never sees or sends one.
      const apiKey = keyFor(wire.backend.kind)
      if (apiKey) wire = { ...wire, backend: { ...wire.backend, apiKey } }
    }
    return pool.command(chatKey, wire).then((reply) => {
      if (reply.ok && command.type === 'model.set' && command.backend) chatBackendKinds.set(chatKey, command.backend.kind)
      if (reply.ok && command.type === 'close') chatBackendKinds.delete(chatKey)
      if (trace) console.log('[engine reply]', JSON.stringify(reply).slice(0, 200))
      return reply
    })
  })

  return {
    ...(options.mockEndpoint ? { interruptMockSessions() { pool.interruptForTest() } } : {}),
    dispose() {
      ipcMain.removeHandler('engine:probe')
      ipcMain.removeHandler('engine:start')
      ipcMain.removeHandler('engine:command')
      ipcMain.removeHandler('engine:set-key')
      ipcMain.removeHandler('engine:key-kinds')
      pool.dispose()
    }
  }
}
