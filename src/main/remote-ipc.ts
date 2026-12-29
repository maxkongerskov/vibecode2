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
  discordBotToken?: string
  discordChannelId?: string
  slackBotToken?: string
  slackChannelId?: string
}

export interface RemoteStatus {
  enabled: boolean
  running: boolean
  url: string | null
  tokenPreview: string | null
  hasTelegramToken: boolean
  telegramChatId: string | null
  hasDiscordToken: boolean
  discordChannelId: string | null
  hasSlackToken: boolean
  slackChannelId: string | null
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
        ...(typeof parsed.telegramChatId === 'string' ? { telegramChatId: parsed.telegramChatId } : {}),
        ...(typeof parsed.discordBotToken === 'string' ? { discordBotToken: parsed.discordBotToken } : {}),
        ...(typeof parsed.discordChannelId === 'string' ? { discordChannelId: parsed.discordChannelId } : {}),
        ...(typeof parsed.slackBotToken === 'string' ? { slackBotToken: parsed.slackBotToken } : {}),
        ...(typeof parsed.slackChannelId === 'string' ? { slackChannelId: parsed.slackChannelId } : {})
      }
    } catch {
      return defaultConfig()
    }
  }
  const config = load()
  let server: Server | null = null
  let telegramTimer: NodeJS.Timeout | null = null
  let discordTimer: NodeJS.Timeout | null = null
  let slackTimer: NodeJS.Timeout | null = null
  let telegramOffset = 0
  let lastDiscordId = ''
  let lastSlackTs = ''
  let lastError: string | null = null
  const pending = new Map<string, {
    chatId: string | null
    resolve?: (text: string) => void
    reply?: (text: string) => Promise<void>
    acpSessionId?: string
    events?: (event: Record<string, unknown>) => void
  }>()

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

  const sendChannel = (channel: string, payload: Record<string, unknown>): boolean => {
    const win = options.getWindow()
    if (!win || win.isDestroyed()) return false
    win.webContents.send(channel, payload)
    return true
  }
  const sendToWindow = (payload: Record<string, unknown>): boolean =>
    sendChannel('workspace:remote:message', payload)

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
      if (method === 'session/list') {
        try {
          const rawSessions = JSON.parse(readFileSync(join(options.storeDir, 'sessions.json'), 'utf8')) as { sessions?: unknown }
          const sessions = Array.isArray(rawSessions.sessions)
            ? rawSessions.sessions
                .filter((entry): entry is { id: string; title?: string; projectRoot?: string } =>
                  Boolean(entry) && typeof entry === 'object' && typeof (entry as { id?: unknown }).id === 'string')
                .map((entry) => ({
                  sessionId: entry.id,
                  title: typeof entry.title === 'string' ? entry.title : '',
                  projectRoot: typeof entry.projectRoot === 'string' ? entry.projectRoot : ''
                }))
            : []
          ok({ sessions })
        } catch {
          ok({ sessions: [] })
        }
        return
      }
      if (method === 'session/prompt') {
        const params = (rpc.params ?? {}) as { prompt?: unknown; sessionId?: unknown }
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
        const wantsStream = (req.headers.accept ?? '').includes('text/event-stream')
        const sessionId = typeof params.sessionId === 'string' && params.sessionId ? params.sessionId : 'vibecode2-active'
        const messageId = randomBytes(8).toString('hex')
        if (wantsStream) {
          res.writeHead(200, {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache',
            connection: 'keep-alive'
          })
          res.flushHeaders?.()
        }
        const events = wantsStream
          ? (update: Record<string, unknown>): void => {
              if (res.writableEnded) return
              res.write(`event: session/update\ndata: ${JSON.stringify({
                jsonrpc: '2.0',
                method: 'session/update',
                params: { sessionId, update }
              })}\n\n`)
            }
          : undefined
        const reply = new Promise<string>((resolvePromise) => {
          const resolve = (value: string): void => resolvePromise(value)
          const entry: {
            chatId: string | null
            resolve?: (text: string) => void
            acpSessionId: string
            events?: (event: Record<string, unknown>) => void
          } = { chatId: null, resolve, acpSessionId: sessionId, ...(events ? { events } : {}) }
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
        if (!sendToWindow({
          id: messageId,
          chatId: null,
          text,
          sessionId: null,
          ...(wantsStream ? { stream: true } : {})
        })) {
          pending.delete(messageId)
          if (wantsStream) {
            if (!res.writableEnded) res.end()
          } else {
            fail(-32000, 'VibeCode2 window is not open.')
          }
          return
        }
        const answer = await reply
        const result = { stopReason: 'end_turn', _meta: { text: answer } }
        if (wantsStream) {
          if (!res.writableEnded) {
            res.write(`event: result\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`)
            res.end()
          }
        } else {
          ok(result)
        }
        return
      }
      if (method === 'session/cancel') {
        const params = (rpc.params ?? {}) as { sessionId?: unknown }
        const wanted = typeof params.sessionId === 'string' ? params.sessionId : null
        let cancelled = 0
        for (const [id, target] of pending) {
          if (!target.acpSessionId) continue
          if (wanted && target.acpSessionId !== wanted) continue
          if (sendChannel('workspace:remote:cancel', { id })) cancelled += 1
        }
        ok({ cancelled: cancelled > 0 })
        return
      }
      if (method === 'session/approval') {
        const params = (rpc.params ?? {}) as { requestId?: unknown; decision?: unknown }
        const requestId = typeof params.requestId === 'string' ? params.requestId : ''
        const allowed = new Set(['once', 'always', 'never', 'deny', 'acceptAll', 'rejectAll'])
        const decision = typeof params.decision === 'string' && allowed.has(params.decision) ? params.decision : ''
        if (!requestId || !decision) {
          fail(-32602, 'session/approval needs requestId and decision (once|always|never|deny|acceptAll|rejectAll)')
          return
        }
        const delivered = sendChannel('workspace:remote:decision', { requestId, decision })
        if (!delivered) fail(-32000, 'VibeCode2 window is not open.')
        else ok({ delivered: true })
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

  const discordReply = async (channelId: string, text: string): Promise<void> => {
    if (!config.discordBotToken) return
    const trimmed = text.trim()
    if (!trimmed) return
    try {
      await fetch(`https://discord.com/api/v10/channels/${encodeURIComponent(channelId)}/messages`, {
        method: 'POST',
        headers: {
          authorization: `Bot ${config.discordBotToken}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({ content: trimmed.slice(0, 2000) })
      })
    } catch {
      lastError = 'Discord reply failed.'
    }
  }

  const pollDiscord = async (): Promise<void> => {
    if (!config.enabled || !config.discordBotToken || !config.discordChannelId) return
    try {
      const url = new URL(`https://discord.com/api/v10/channels/${encodeURIComponent(config.discordChannelId)}/messages`)
      url.searchParams.set('limit', '20')
      if (lastDiscordId) url.searchParams.set('after', lastDiscordId)
      const response = await fetch(url, {
        headers: { authorization: `Bot ${config.discordBotToken}` }
      })
      if (!response.ok) {
        lastError = `Discord HTTP ${response.status}`
        return
      }
      const payload = (await response.json()) as Array<{ id?: string; content?: string; author?: { bot?: boolean } }>
      const messages = Array.isArray(payload) ? payload.slice().sort((a, b) => String(a.id ?? '').localeCompare(String(b.id ?? ''))) : []
      for (const message of messages) {
        const messageId = typeof message.id === 'string' ? message.id : ''
        if (!messageId) continue
        if (!lastDiscordId || messageId.localeCompare(lastDiscordId) > 0) lastDiscordId = messageId
        if (message.author?.bot) continue
        const text = message.content?.trim() ?? ''
        if (!text) continue
        const channelId = config.discordChannelId
        const id = randomBytes(8).toString('hex')
        pending.set(id, { chatId: null, reply: (reply) => discordReply(channelId, reply) })
        sendToWindow({ id, chatId: null, text, sessionId: null })
      }
    } catch {
      lastError = 'Discord poll failed.'
    }
  }

  const slackReply = async (channelId: string, text: string): Promise<void> => {
    if (!config.slackBotToken) return
    const trimmed = text.trim()
    if (!trimmed) return
    try {
      const response = await fetch('https://slack.com/api/chat.postMessage', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.slackBotToken}`,
          'content-type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({ channel: channelId, text: trimmed.slice(0, 3000) }).toString()
      })
      const payload = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!response.ok || payload.ok === false) lastError = `Slack reply failed${payload.error ? `: ${payload.error}` : ''}.`
    } catch {
      lastError = 'Slack reply failed.'
    }
  }

  const pollSlack = async (): Promise<void> => {
    if (!config.enabled || !config.slackBotToken || !config.slackChannelId) return
    try {
      const url = new URL('https://slack.com/api/conversations.history')
      url.searchParams.set('channel', config.slackChannelId)
      url.searchParams.set('limit', '20')
      if (lastSlackTs) url.searchParams.set('oldest', lastSlackTs)
      const response = await fetch(url, {
        headers: { authorization: `Bearer ${config.slackBotToken}` }
      })
      const payload = (await response.json()) as {
        ok?: boolean
        error?: string
        messages?: Array<{ ts?: string; text?: string; bot_id?: string; subtype?: string }>
      }
      if (!response.ok || payload.ok === false) {
        lastError = `Slack ${payload.error ?? `HTTP ${response.status}`}`
        return
      }
      const messages = (payload.messages ?? []).slice().sort((a, b) => Number(a.ts ?? 0) - Number(b.ts ?? 0))
      for (const message of messages) {
        const ts = typeof message.ts === 'string' ? message.ts : ''
        if (!ts) continue
        if (!lastSlackTs || Number(ts) > Number(lastSlackTs)) lastSlackTs = ts
        if (message.bot_id || message.subtype === 'bot_message') continue
        const text = message.text?.trim() ?? ''
        if (!text) continue
        const channelId = config.slackChannelId
        const id = randomBytes(8).toString('hex')
        pending.set(id, { chatId: null, reply: (reply) => slackReply(channelId, reply) })
        sendToWindow({ id, chatId: null, text, sessionId: null })
      }
    } catch {
      lastError = 'Slack poll failed.'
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
        pending.set(id, { chatId, reply: (reply) => telegramReply(chatId, reply) })
        sendToWindow({ id, chatId, text, sessionId: null })
      }
    } catch {
      lastError = 'Telegram poll failed.'
    }
  }

  const syncServices = (): void => {
    if (config.enabled) startServer()
    else stopServer()
    for (const timer of [telegramTimer, discordTimer, slackTimer]) {
      if (timer) clearInterval(timer)
    }
    telegramTimer = null
    discordTimer = null
    slackTimer = null
    if (config.enabled && config.telegramBotToken) {
      void pollTelegram()
      telegramTimer = setInterval(() => void pollTelegram(), options.pollIntervalMs ?? 4000)
    }
    if (config.enabled && config.discordBotToken && config.discordChannelId) {
      void pollDiscord()
      discordTimer = setInterval(() => void pollDiscord(), options.pollIntervalMs ?? 2500)
    }
    if (config.enabled && config.slackBotToken && config.slackChannelId) {
      void pollSlack()
      slackTimer = setInterval(() => void pollSlack(), options.pollIntervalMs ?? 3000)
    }
  }

  const status = (): RemoteStatus => ({
    enabled: config.enabled,
    running: server !== null,
    url: server ? `http://127.0.0.1:${config.port}` : null,
    tokenPreview: config.token ? `${config.token.slice(0, 6)}…${config.token.slice(-4)}` : null,
    hasTelegramToken: Boolean(config.telegramBotToken),
    telegramChatId: config.telegramChatId ?? null,
    hasDiscordToken: Boolean(config.discordBotToken),
    discordChannelId: config.discordChannelId ?? null,
    hasSlackToken: Boolean(config.slackBotToken),
    slackChannelId: config.slackChannelId ?? null,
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
    if (typeof patch.discordBotToken === 'string') {
      const token = patch.discordBotToken.trim()
      if (token) config.discordBotToken = token
      else delete config.discordBotToken
    }
    if (typeof patch.discordChannelId === 'string') {
      const channel = patch.discordChannelId.trim()
      if (channel) config.discordChannelId = channel
      else delete config.discordChannelId
    }
    if (typeof patch.slackBotToken === 'string') {
      const token = patch.slackBotToken.trim()
      if (token) config.slackBotToken = token
      else delete config.slackBotToken
    }
    if (typeof patch.slackChannelId === 'string') {
      const channel = patch.slackChannelId.trim()
      if (channel) config.slackChannelId = channel
      else delete config.slackChannelId
    }
    persist()
    if (!config.enabled) stopServer()
    syncServices()
    return status()
  })
  ipcMain.handle('remote:event', (_event, rawId: unknown, rawEvent: unknown) => {
    const id = typeof rawId === 'string' ? rawId : ''
    const target = pending.get(id)
    if (!target?.events || typeof rawEvent !== 'object' || rawEvent === null) return false
    target.events(rawEvent as Record<string, unknown>)
    return true
  })
  ipcMain.handle('remote:reply', async (_event, rawId: unknown, rawText: unknown) => {
    const id = typeof rawId === 'string' ? rawId : ''
    const text = typeof rawText === 'string' ? rawText : ''
    const target = pending.get(id)
    if (!target) return false
    pending.delete(id)
    target.resolve?.(text)
    if (target.reply) await target.reply(text)
    else if (target.chatId) await telegramReply(target.chatId, text)
    return true
  })

  return {
    dispose() {
      stopServer()
      for (const timer of [telegramTimer, discordTimer, slackTimer]) {
        if (timer) clearInterval(timer)
      }
      ipcMain.removeHandler('remote:status')
      ipcMain.removeHandler('remote:configure')
      ipcMain.removeHandler('remote:event')
      ipcMain.removeHandler('remote:reply')
    }
  }
}
