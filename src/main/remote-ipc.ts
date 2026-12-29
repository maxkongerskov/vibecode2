// Local Remote API + Telegram bot gateway. Off by default; loopback-only HTTP API with
// bearer token, and an optional Telegram long-poll bridge. Main routes inbound messages
// to the renderer over IPC and relays replies back.
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { ipcMain, type BrowserWindow } from 'electron'

export interface RemoteConfig {
  enabled: boolean
  port: number
  token: string
  telegramBotToken?: string
  telegramChatId?: string
}

export interface RemoteStatus {
  enabled: boolean
  running: boolean
  url: string | null
  tokenPreview: string | null
  hasTelegramToken: boolean
  telegramChatId: string | null
  lastError: string | null
}

export interface RemoteIpcOptions {
  storeDir: string
  getWindow(): BrowserWindow | null
  /** Telegram poll cadence; tests shorten it. */
  pollIntervalMs?: number
}

export interface RemoteIpc {
  dispose(): void
}

const DEFAULT_PORT = 47821
const CONFIG_FILE = 'remote.json'

function defaultConfig(): RemoteConfig {
  return { enabled: false, port: DEFAULT_PORT, token: randomBytes(24).toString('hex') }
}

export function registerRemoteIpc(options: RemoteIpcOptions): RemoteIpc {
  const file = join(options.storeDir, CONFIG_FILE)
  const load = (): RemoteConfig => {
    try {
      if (!existsSync(file)) return defaultConfig()
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<RemoteConfig>
      return {
        enabled: parsed.enabled === true,
        port: Number.isInteger(parsed.port) && parsed.port! > 0 && parsed.port! < 65536 ? parsed.port! : DEFAULT_PORT,
        token: typeof parsed.token === 'string' && parsed.token.length >= 16 ? parsed.token : randomBytes(24).toString('hex'),
        ...(typeof parsed.telegramBotToken === 'string' ? { telegramBotToken: parsed.telegramBotToken } : {}),
        ...(typeof parsed.telegramChatId === 'string' ? { telegramChatId: parsed.telegramChatId } : {})
      }
    } catch {
      return defaultConfig()
    }
  }
  const config = load()
  let server: Server | null = null
  let telegramTimer: NodeJS.Timeout | null = null
  let telegramOffset = 0
  let lastError: string | null = null
  const pending = new Map<string, { chatId: string | null; resolve?: (text: string) => void }>()

  const persist = (): void => {
    try {
      mkdirSync(options.storeDir, { recursive: true })
      writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      try {
        chmodSync(file, 0o600)
      } catch {
        // best effort
      }
    } catch {
      lastError = 'Could not save remote settings.'
    }
  }

  const sendToWindow = (payload: Record<string, unknown>): boolean => {
    const win = options.getWindow()
    if (!win || win.isDestroyed()) return false
    win.webContents.send('workspace:remote:message', payload)
    return true
  }

  const readBody = (req: IncomingMessage): Promise<string> =>
    new Promise((resolve) => {
      let body = ''
      req.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8')
        if (body.length > 64_000) req.destroy()
      })
      req.on('end', () => resolve(body))
    })

  const sendJson = (res: ServerResponse, code: number, body: unknown): void => {
    res.writeHead(code, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${config.port}`)
    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true, app: 'VibeCode2', version: '0.0.1' })
      return
    }
    const auth = req.headers.authorization ?? ''
    if (auth !== `Bearer ${config.token}`) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized' })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/message') {
      const raw = await readBody(req)
      let body: { text?: unknown; sessionId?: unknown }
      try {
        body = JSON.parse(raw) as { text?: unknown; sessionId?: unknown }
      } catch {
        sendJson(res, 400, { ok: false, error: 'Invalid JSON' })
        return
      }
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (!text) {
        sendJson(res, 400, { ok: false, error: 'text is required' })
        return
      }
      const id = randomBytes(8).toString('hex')
      sendToWindow({ id, chatId: null, text, sessionId: typeof body.sessionId === 'string' ? body.sessionId : null })
      sendJson(res, 202, { ok: true, id })
      return
    }
    if (req.method === 'POST' && url.pathname === '/acp') {
      const raw = await readBody(req)
      let rpc: { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown }
      try {
        rpc = JSON.parse(raw) as typeof rpc
      } catch {
        sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } })
        return
      }
      const id = rpc.id ?? null
      const method = typeof rpc.method === 'string' ? rpc.method : ''
      if (!('id' in rpc)) {
        // ACP notifications (e.g. session/cancel) get no JSON-RPC response body.
        res.writeHead(202, { 'content-type': 'application/json' })
        res.end()
        return
      }
      const ok = (result: unknown): void => sendJson(res, 200, { jsonrpc: '2.0', id, result })
      const fail = (code: number, message: string): void => sendJson(res, 200, { jsonrpc: '2.0', id, error: { code, message } })
      if (method === 'initialize') {
        ok({
          protocolVersion: 1,
          agentCapabilities: { loadSession: false, promptCapabilities: { image: false, audio: false, embeddedContext: false } },
          authMethods: []
        })
        return
      }
      if (method === 'session/new') {
        ok({ sessionId: 'vibecode2-active' })
        return
      }
      if (method === 'session/prompt') {
        const params = (rpc.params ?? {}) as { prompt?: unknown }
        const blocks = Array.isArray(params.prompt) ? params.prompt : []
        const text = blocks
          .map((block) => (block && typeof block === 'object' && (block as { type?: unknown }).type === 'text' && typeof (block as { text?: unknown }).text === 'string' ? (block as { text: string }).text : ''))
          .filter(Boolean)
          .join('\n')
          .trim()
        if (!text) {
          fail(-32602, 'session/prompt needs at least one text block')
          return
        }
        const messageId = randomBytes(8).toString('hex')
        const reply = new Promise<string>((resolvePromise) => {
          const resolve = (value: string): void => resolvePromise(value)
          const entry = { chatId: null, resolve }
          pending.set(messageId, entry)
          const timer = setTimeout(() => {
            if (pending.get(messageId) === entry) {
              pending.delete(messageId)
              resolve('Timed out waiting for the active chat to finish.')
            }
          }, 5 * 60_000)
          entry.resolve = (value: string) => {
            clearTimeout(timer)
            resolve(value)
          }
        })
        if (!sendToWindow({ id: messageId, chatId: null, text, sessionId: null })) {
          pending.delete(messageId)
          fail(-32000, 'VibeCode2 window is not open.')
          return
        }
        const answer = await reply
        ok({ stopReason: 'end_turn', _meta: { text: answer } })
        return
      }
      if (method === 'session/cancel') {
        ok({ cancelled: true })
        return
      }
      fail(-32601, `Unknown ACP method: ${method || '(missing)'}`)
      return
    }
    sendJson(res, 404, { ok: false, error: 'Not found' })
  }

  const startServer = (): void => {
    if (server) return
    try {
      server = createServer((req, res) => {
        void handleRequest(req, res).catch(() => sendJson(res, 500, { ok: false, error: 'Internal error' }))
      })
      server.on('error', (error) => {
        lastError = error.message
        server = null
      })
      server.listen(config.port, '127.0.0.1', () => {
        lastError = null
      })
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'Could not start API server.'
    }
  }

  const stopServer = (): void => {
    if (!server) return
    server.close()
    server = null
  }

  const telegramReply = async (chatId: string, text: string): Promise<void> => {
    if (!config.telegramBotToken) return
    const trimmed = text.trim()
    if (!trimmed) return
    try {
      await fetch(`https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: trimmed.slice(0, 4000) })
      })
    } catch {
      lastError = 'Telegram reply failed.'
    }
  }

  const pollTelegram = async (): Promise<void> => {
    if (!config.enabled || !config.telegramBotToken) return
    try {
      const response = await fetch(
        `https://api.telegram.org/bot${config.telegramBotToken}/getUpdates?timeout=0&offset=${telegramOffset}`
      )
      if (!response.ok) {
        lastError = `Telegram HTTP ${response.status}`
        return
      }
      const payload = (await response.json()) as {
        ok?: boolean
        result?: Array<{ update_id: number; message?: { chat?: { id?: number }; text?: string } }>
      }
      for (const update of payload.result ?? []) {
        telegramOffset = Math.max(telegramOffset, update.update_id + 1)
        const chatId = update.message?.chat?.id !== undefined ? String(update.message.chat.id) : ''
        const text = update.message?.text?.trim() ?? ''
        if (!chatId || !text) continue
        if (config.telegramChatId && chatId !== config.telegramChatId) continue
        const id = randomBytes(8).toString('hex')
        pending.set(id, { chatId })
        sendToWindow({ id, chatId, text, sessionId: null })
      }
    } catch {
      lastError = 'Telegram poll failed.'
    }
  }

  const syncServices = (): void => {
    if (config.enabled) startServer()
    else stopServer()
    if (telegramTimer) {
      clearInterval(telegramTimer)
      telegramTimer = null
    }
    if (config.enabled && config.telegramBotToken) {
      void pollTelegram()
      telegramTimer = setInterval(() => void pollTelegram(), options.pollIntervalMs ?? 4000)
    }
  }

  const status = (): RemoteStatus => ({
    enabled: config.enabled,
    running: server !== null,
    url: server ? `http://127.0.0.1:${config.port}` : null,
    tokenPreview: config.token ? `${config.token.slice(0, 6)}…${config.token.slice(-4)}` : null,
    hasTelegramToken: Boolean(config.telegramBotToken),
    telegramChatId: config.telegramChatId ?? null,
    lastError
  })

  persist()
  syncServices()

  ipcMain.handle('remote:status', () => status())
  ipcMain.handle('remote:configure', (_event, raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) return status()
    const patch = raw as Record<string, unknown>
    if (typeof patch.enabled === 'boolean') config.enabled = patch.enabled
    if (typeof patch.port === 'number' && Number.isInteger(patch.port) && patch.port > 0 && patch.port < 65536) {
      config.port = patch.port
    }
    if (typeof patch.token === 'string' && patch.token.trim().length >= 16) config.token = patch.token.trim()
    if (typeof patch.telegramBotToken === 'string') {
      const token = patch.telegramBotToken.trim()
      if (token) config.telegramBotToken = token
      else delete config.telegramBotToken
    }
    if (typeof patch.telegramChatId === 'string') {
      const chat = patch.telegramChatId.trim()
      if (chat) config.telegramChatId = chat
      else delete config.telegramChatId
    }
    persist()
    if (!config.enabled) stopServer()
    syncServices()
    return status()
  })
  ipcMain.handle('remote:reply', async (_event, rawId: unknown, rawText: unknown) => {
    const id = typeof rawId === 'string' ? rawId : ''
    const text = typeof rawText === 'string' ? rawText : ''
    const target = pending.get(id)
    if (!target) return false
    pending.delete(id)
    target.resolve?.(text)
    if (target.chatId) await telegramReply(target.chatId, text)
    return true
  })

  return {
    dispose() {
      stopServer()
      if (telegramTimer) clearInterval(telegramTimer)
      ipcMain.removeHandler('remote:status')
      ipcMain.removeHandler('remote:configure')
      ipcMain.removeHandler('remote:reply')
    }
  }
}
