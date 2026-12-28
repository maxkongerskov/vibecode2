// IPC surface for the engine. The renderer reaches main only through these channels
// (exposed as `window.vibe.engine` in preload); every payload is validated here before
// it reaches the sidecar, and every protocol event is forwarded back in order.
import { ipcMain, type BrowserWindow } from 'electron'
import {
  EngineHost,
  resolveSidecarBinary,
  sanitizeCommand,
  sanitizeStartInput,
  type EngineCommand
} from '@modules/engine-bridge'

export interface EngineIpcOptions {
  appPath: string
  clientVersion: string
  getWindow(): BrowserWindow | null
  /** Diagnostics hook (Phase-5 smoke): every validated command before it reaches the sidecar. */
  onCommand?(command: EngineCommand): void
}

export interface EngineIpc {
  dispose(): void
}

export function registerEngineIpc(options: EngineIpcOptions): EngineIpc {
  const send = (channel: string, payload: unknown): void => {
    const win = options.getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }

  const host = new EngineHost({
    binaryPath: resolveSidecarBinary(options.appPath),
    clientVersion: options.clientVersion,
    onEvent: (message) => send('engine:event', message),
    onExit: (info) =>
      send('engine:exit', {
        code: info.code,
        signal: info.signal,
        ...(info.reason ? { reason: info.reason } : {})
      })
  })

  ipcMain.handle('engine:probe', (_event, raw: unknown) => {
    if (typeof raw !== 'string' || raw.length > 400) {
      return {
        ok: false,
        baseURL: '',
        models: [],
        latencyMs: 0,
        probedAt: Date.now(),
        error: 'Base URL must be an http(s) URL'
      }
    }
    return host.probe(raw)
  })

  ipcMain.handle('engine:start', (_event, raw: unknown) => {
    const input = sanitizeStartInput(raw)
    if (!input) return { ok: false, code: 'bad_request', message: 'invalid session.start input' }
    return host.start(input)
  })

  ipcMain.handle('engine:command', (_event, raw: unknown) => {
    const command = sanitizeCommand(raw)
    if (!command) return { ok: false, code: 'bad_request', message: 'invalid engine command' }
    options.onCommand?.(command)
    return host.command(command)
  })

  return {
    dispose() {
      ipcMain.removeHandler('engine:probe')
      ipcMain.removeHandler('engine:start')
      ipcMain.removeHandler('engine:command')
      host.dispose()
    }
  }
}
