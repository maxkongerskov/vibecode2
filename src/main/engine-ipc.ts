// IPC surface for the engine. The renderer reaches main only through these channels
// (exposed as `window.vibe.engine` in preload); every payload is validated here before
// it reaches the sidecar, and every protocol event is forwarded back in order.
import { ipcMain, type BrowserWindow } from 'electron'
import type { BackendKind } from '@modules/protocol'
import {
  EngineHost,
  resolveSidecarBinary,
  sanitizeCommand,
  sanitizeStartInput,
  type EngineCommand
} from '@modules/engine-bridge'
import type { ApiKeyStore } from './api-keys'

export type { ApiKeyStore }

export interface EngineIpcOptions {
  appPath: string
  clientVersion: string
  getWindow(): BrowserWindow | null
  /** Diagnostics hook (Phase-5 smoke): every validated command before it reaches the sidecar. */
  onCommand?(command: EngineCommand): void
  apiKeys?: ApiKeyStore
}

export interface EngineIpc {
  dispose(): void
}

export function registerEngineIpc(options: EngineIpcOptions): EngineIpc {
  const send = (channel: string, payload: unknown): void => {
    const win = options.getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }

  const trace = process.env.VIBECODE2_ENGINE_TRACE === '1'
  const host = new EngineHost({
    binaryPath: resolveSidecarBinary(options.appPath),
    clientVersion: options.clientVersion,
    onEvent: (message) => {
      if (trace) console.log(`[engine event ${new Date().toISOString()}]`, JSON.stringify(message).slice(0, 300))
      send('engine:event', message)
    },
    onExit: (info) => {
      if (trace) console.log('[engine exit]', JSON.stringify({ code: info.code, signal: info.signal, reason: info.reason, stderr: info.stderr.slice(-800) }))
      send('engine:exit', {
        code: info.code,
        signal: info.signal,
        ...(info.reason ? { reason: info.reason } : {})
      })
    }
  })

  // The key belongs to the backend kind, not to whoever is asking: main looks it up, so no surface
  // ever sees or chooses it.
  const keyFor = (kind: unknown): string | undefined =>
    options.apiKeys && typeof kind === 'string' ? options.apiKeys.read(kind as BackendKind) : undefined

  ipcMain.handle('engine:probe', (_event, raw: unknown) => {
    // A bare URL still works for older callers; `{ baseURL, kind }` lets main add the key.
    const record = typeof raw === 'object' && raw !== null ? (raw as { baseURL?: unknown; kind?: unknown }) : null
    const baseURL = typeof raw === 'string' ? raw : typeof record?.baseURL === 'string' ? record.baseURL : ''
    if (!baseURL || baseURL.length > 400) {
      return {
        ok: false,
        baseURL: '',
        models: [],
        latencyMs: 0,
        probedAt: Date.now(),
        error: 'Base URL must be an http(s) URL'
      }
    }
    return host.probe(baseURL, { apiKey: keyFor(record?.kind) })
  })

  ipcMain.handle('engine:start', (_event, raw: unknown) => {
    const input = sanitizeStartInput(raw)
    if (!input) return { ok: false, code: 'bad_request', message: 'invalid session.start input' }
    const apiKey = keyFor(input.backend.kind)
    return host.start(apiKey ? { ...input, backend: { ...input.backend, apiKey } } : input)
  })

  // Keys: set and clear only. The renderer's half of the bargain is the kinds that have one.
  ipcMain.handle('engine:set-key', (_event, rawKind: unknown, rawKey: unknown) => {
    if (!options.apiKeys || typeof rawKind !== 'string') return false
    if (rawKey !== null && typeof rawKey !== 'string') return false
    return options.apiKeys.set(rawKind as BackendKind, rawKey)
  })

  ipcMain.handle('engine:key-kinds', () => options.apiKeys?.kinds() ?? [])

  ipcMain.handle('engine:command', (_event, raw: unknown) => {
    const command = sanitizeCommand(raw)
    if (!command) return { ok: false, code: 'bad_request', message: 'invalid engine command' }
    if (trace) console.log(`[engine command ${new Date().toISOString()}]`, JSON.stringify(command).slice(0, 200))
    options.onCommand?.(command)
    return host.command(command).then((reply) => {
      if (trace) console.log('[engine reply]', JSON.stringify(reply).slice(0, 200))
      return reply
    })
  })

  return {
    dispose() {
      ipcMain.removeHandler('engine:probe')
      ipcMain.removeHandler('engine:start')
      ipcMain.removeHandler('engine:command')
      ipcMain.removeHandler('engine:set-key')
      ipcMain.removeHandler('engine:key-kinds')
      host.dispose()
    }
  }
}
