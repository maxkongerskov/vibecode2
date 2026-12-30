// Local Remote API + Telegram bot gateway. Off by default; loopback-only HTTP API with
// bearer token, and an optional Telegram long-poll bridge. Main routes inbound messages
// to the renderer over IPC and relays replies back.
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { ipcMain, type BrowserWindow } from 'electron'
import { AcpEvents, writeAcpFrame } from './acp-events'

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
export const ACP_ACTIVE_SESSION_ID = 'vibecode2-active'
const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/

interface StoredSessionEntry {
  sessionId: string
  title: string
  projectRoot: string
  updatedAt: number | null
  turns: number | null
  preview: string
}

interface PendingEntry {
  chatId: string | null
  resolve?: (text: string, stopReason?: string) => void
  reply?: (text: string) => Promise<void>
  acpSessionId?: string
  boundSessionId?: string
  cancelling?: boolean
  events?: (event: Record<string, unknown>) => void
  cleanup?: () => void
}

interface ControlResult {
  ok: boolean
  sessionId?: string
  title?: string
  projectRoot?: string
  closed?: number
  error?: string
  /** Internal only; never serialized back to the renderer. */
  reason?: 'window-closed' | 'timeout' | 'send-failed'
}

function safeSessionId(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.includes('..')) return null
  return SESSION_ID_PATTERN.test(raw) ? raw : null
}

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
  let activeSessionId: string | null = null
  const pending = new Map<string, PendingEntry>()
  const promptWaiters = new Map<string, Promise<{ text: string; stopReason: string; cursor: number }>>()
  const journal = new AcpEvents(options.storeDir)
  try {
    journal.recoverInFlightPrompts()
  } catch {
    // best effort: an unreadable journal is handled by the normal request path
  }
  const controlPending = new Map<string, (result: ControlResult) => void>()

  const readStoredSessions = (): StoredSessionEntry[] => {
    try {
      const rawSessions = JSON.parse(readFileSync(join(options.storeDir, 'sessions.json'), 'utf8')) as { sessions?: unknown }
      if (!Array.isArray(rawSessions.sessions)) return []
      const out: StoredSessionEntry[] = []
      const seen = new Set<string>()
      for (const entry of rawSessions.sessions) {
        if (!entry || typeof entry !== 'object') continue
        const record = entry as Record<string, unknown>
        const id = safeSessionId(record.id)
        if (!id || seen.has(id)) continue
        seen.add(id)
        out.push({
          sessionId: id,
          title: typeof record.title === 'string' ? record.title : '',
          projectRoot: typeof record.projectRoot === 'string' ? record.projectRoot : '',
          updatedAt: typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt) ? record.updatedAt : null,
          turns: typeof record.turns === 'number' && Number.isFinite(record.turns) ? record.turns : null,
          preview: typeof record.preview === 'string' ? record.preview.slice(0, 280) : ''
        })
      }
      return out
    } catch {
      return []
    }
  }
  const storedSessionExists = (id: string): boolean => readStoredSessions().some((entry) => entry.sessionId === id)
  const storedSession = (id: string | null): StoredSessionEntry | null =>
    id ? readStoredSessions().find((entry) => entry.sessionId === id) ?? null : null

  /** Main → renderer request/response control call, bounded by a timeout. */
  const requestRenderer = (
    channel: string,
    payload: Record<string, unknown>,
    timeoutMs = 8000
  ): Promise<ControlResult> => {
    const win = options.getWindow()
    if (!win || win.isDestroyed()) {
      return Promise.resolve({ ok: false, error: 'VibeCode2 window is not open.', reason: 'window-closed' })
    }
    const requestId = randomBytes(8).toString('hex')
    return new Promise<ControlResult>((resolvePromise) => {
      let timer: NodeJS.Timeout | null = null
      const settle = (result: ControlResult): void => {
        if (!controlPending.has(requestId)) return
        controlPending.delete(requestId)
        if (timer) clearTimeout(timer)
        resolvePromise(result)
      }
      timer = setTimeout(
        () => settle({ ok: false, error: 'The VibeCode2 window did not answer.', reason: 'timeout' }),
        timeoutMs
      )
      controlPending.set(requestId, settle)
      try {
        win.webContents.send(channel, { ...payload, requestId })
      } catch {
        settle({ ok: false, error: 'Could not reach the VibeCode2 window.', reason: 'send-failed' })
      }
    })
  }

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

  const storeCollectionCount = (name: string, key: string): number | null => {
    try {
      const raw = JSON.parse(readFileSync(join(options.storeDir, name), 'utf8')) as Record<string, unknown>
      const value = raw[key]
      return Array.isArray(value) ? value.length : null
    } catch {
      return null
    }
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
    if (req.method === 'GET' && (url.pathname === '/api/status' || url.pathname === '/status')) {
      const active = storedSession(activeSessionId)
      const pendingSessions = [
        ...new Set(
          [...pending.values()]
            .map((entry) => entry.acpSessionId)
            .filter((id): id is string => typeof id === 'string' && id.length > 0)
        )
      ]
      sendJson(res, 200, {
        ok: true,
        app: 'VibeCode2',
        version: '0.0.1',
        running: server !== null,
        uptimeSeconds: Math.floor(process.uptime()),
        platform: process.platform,
        node: process.versions.node,
        storeDir: options.storeDir,
        activeSessionId,
        activeSession: active
          ? {
              sessionId: active.sessionId,
              title: active.title,
              projectRoot: active.projectRoot,
              updatedAt: active.updatedAt,
              turns: active.turns
            }
          : null,
        pendingRequests: pending.size,
        pendingSessionIds: pendingSessions,
        counts: {
          sessions: storeCollectionCount('sessions.json', 'sessions'),
          projects: storeCollectionCount('projects.json', 'projects')
        },
        channels: {
          telegram: Boolean(config.telegramBotToken),
          discord: Boolean(config.discordBotToken),
          slack: Boolean(config.slackBotToken)
        }
      })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/message') {
      const raw = await readBody(req)
      let body: { text?: unknown; sessionId?: unknown; messageId?: unknown }
      try {
        body = JSON.parse(raw) as { text?: unknown; sessionId?: unknown; messageId?: unknown }
      } catch {
        sendJson(res, 400, { ok: false, error: 'Invalid JSON' })
        return
      }
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (!text) {
        sendJson(res, 400, { ok: false, error: 'text is required' })
        return
      }
      const headerKey = req.headers['idempotency-key'] ?? req.headers['x-idempotency-key']
      const explicitIdRaw =
        typeof body.messageId === 'string'
          ? body.messageId.trim()
          : Array.isArray(headerKey)
            ? headerKey[0]?.trim() ?? ''
            : typeof headerKey === 'string'
              ? headerKey.trim()
              : ''
      const explicitId = explicitIdRaw.length > 0 && explicitIdRaw.length <= 120 ? explicitIdRaw : ''
      if (explicitIdRaw.length > 120) {
        sendJson(res, 400, { ok: false, error: 'messageId is too long' })
        return
      }
      let sessionId: string | null = null
      if (body.sessionId !== undefined && body.sessionId !== null && body.sessionId !== '') {
        const requested = safeSessionId(body.sessionId)
        if (!requested) {
          sendJson(res, 400, { ok: false, error: 'Invalid sessionId' })
          return
        }
        if (requested !== ACP_ACTIVE_SESSION_ID) {
          if (!storedSessionExists(requested)) {
            sendJson(res, 404, { ok: false, error: 'No such session' })
            return
          }
          sessionId = requested
          activeSessionId = requested
        }
      }
      const id = explicitId || randomBytes(8).toString('hex')
      const admission = journal.admitPrompt({
        key: explicitId ? `api:${explicitId}` : `api:${id}`,
        session: sessionId ?? ACP_ACTIVE_SESSION_ID,
        messageId: id,
        text
      })
      if (admission.duplicate) {
        if (admission.conflict || admission.status === 'failed') {
          sendJson(res, 409, { ok: false, error: admission.error ?? 'This message could not be delivered.' })
          return
        }
        const stored = admission.result as { id?: string } | undefined
        sendJson(res, 202, { ok: true, id: stored?.id ?? id, duplicate: true })
        return
      }
      const sent = sendToWindow({ id, chatId: null, text, sessionId })
      if (!sent) {
        journal.finishPrompt(`api:${id}`, { status: 'failed', error: 'VibeCode2 window is not open.' })
        sendJson(res, 503, { ok: false, error: 'VibeCode2 window is not open.' })
        return
      }
      journal.finishPrompt(explicitId ? `api:${explicitId}` : `api:${id}`, { status: 'completed', result: { id } })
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
      const notification = !('id' in rpc)
      if (notification && method !== 'session/cancel') {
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
          agentCapabilities: {
            loadSession: true,
            promptCapabilities: { image: false, audio: false, embeddedContext: false },
            sessionCapabilities: { list: true, resume: true, close: true, fork: true, replay: true }
          },
          authMethods: []
        })
        return
      }
      if (method === 'session/new') {
        const created = await requestRenderer('workspace:remote:new', {}, 350)
        if (created.ok) {
          const sessionId = safeSessionId(created.sessionId)
          if (!sessionId) {
            fail(-32000, 'VibeCode2 did not return a valid session id.')
            return
          }
          activeSessionId = sessionId
          const stored = storedSession(sessionId)
          const title = created.title ?? stored?.title
          const projectRoot = created.projectRoot ?? stored?.projectRoot
          ok({
            sessionId,
            ...(title ? { title } : {}),
            ...(projectRoot ? { projectRoot } : {})
          })
          return
        }
        if (created.reason === 'window-closed' || created.reason === 'send-failed') {
          fail(-32000, created.error ?? 'VibeCode2 window is not open.')
          return
        }
        if (created.reason === 'timeout') {
          // Older renderers / test harnesses have no chat creator; preserve the active-chat alias.
          activeSessionId = ACP_ACTIVE_SESSION_ID
          ok({ sessionId: ACP_ACTIVE_SESSION_ID })
          return
        }
        fail(-32000, created.error ?? 'Could not create a chat.')
        return
      }
      if (method === 'session/load' || method === 'session/resume' || method === 'session/replay' || method === 'session/fork') {
        const params = (rpc.params ?? {}) as { sessionId?: unknown; cursor?: unknown }
        const sessionId = safeSessionId(params.sessionId)
        if (!sessionId) {
          fail(-32602, `${method} needs a valid sessionId`)
          return
        }
        if (!storedSessionExists(sessionId)) {
          fail(-32004, `No such session: ${sessionId}`)
          return
        }
        const cursor = params.cursor === undefined ? 0 : params.cursor
        if (typeof cursor !== 'number' || !Number.isSafeInteger(cursor) || cursor < 0) {
          fail(-32602, 'cursor must be a nonnegative integer')
          return
        }
        if (method === 'session/replay') {
          ok({ sessionId, ...journal.replay(sessionId, cursor) })
          return
        }
        if (method === 'session/fork') {
          const fork = await requestRenderer('workspace:remote:new', { forkFrom: sessionId })
          const child = safeSessionId(fork.sessionId)
          if (!fork.ok || !child || child === sessionId) { fail(-32000, fork.error ?? 'Could not fork chat'); return }
          activeSessionId = child
          ok({ sessionId: child, parentSessionId: sessionId, cursor: 0 })
          return
        }
        const selected = await requestRenderer('workspace:remote:select', { sessionId })
        if (!selected.ok) {
          if (selected.error === 'No such chat.' || selected.error === 'No such session.') {
            fail(-32004, selected.error)
          } else {
            fail(-32000, selected.error ?? 'Could not select that session.')
          }
          return
        }
        const resolvedId = safeSessionId(selected.sessionId) ?? sessionId
        activeSessionId = resolvedId
        const stored = storedSession(resolvedId)
        ok({
          sessionId: resolvedId,
          ...(method === 'session/resume' ? journal.replay(resolvedId, cursor) : {}),
          title: selected.title ?? stored?.title ?? '',
          projectRoot: selected.projectRoot ?? stored?.projectRoot ?? ''
        })
        return
      }
      if (method === 'session/list') {
        const sessions = readStoredSessions().map((entry) => ({
          sessionId: entry.sessionId,
          title: entry.title,
          projectRoot: entry.projectRoot,
          ...(entry.updatedAt !== null ? { updatedAt: entry.updatedAt } : {}),
          ...(entry.turns !== null ? { turns: entry.turns } : {})
        }))
        ok({ sessions })
        return
      }
      if (method === 'session/prompt') {
        const params = (rpc.params ?? {}) as {
          prompt?: unknown
          sessionId?: unknown
          messageId?: unknown
          _meta?: { messageId?: unknown }
        }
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
        let targetSessionId: string | null = null
        if (params.sessionId !== undefined && params.sessionId !== null && params.sessionId !== '') {
          const requested = safeSessionId(params.sessionId)
          if (!requested) {
            fail(-32602, 'session/prompt sessionId must be a plain session id')
            return
          }
          if (requested !== ACP_ACTIVE_SESSION_ID) {
            if (!storedSessionExists(requested)) {
              fail(-32004, `No such session: ${requested}`)
              return
            }
            targetSessionId = requested
          }
        }
        const explicitRaw =
          typeof params.messageId === 'string'
            ? params.messageId.trim()
            : typeof params._meta?.messageId === 'string'
              ? params._meta.messageId.trim()
              : ''
        if (explicitRaw.length > 120) {
          fail(-32602, 'messageId is too long')
          return
        }
        const explicitId = explicitRaw.length > 0 ? explicitRaw : ''
        const wantsStream = (req.headers.accept ?? '').includes('text/event-stream')
        let sessionId = targetSessionId ?? ACP_ACTIVE_SESSION_ID
        const messageId = explicitId || randomBytes(8).toString('hex')
        const digest = createHash('sha256').update(text).digest('hex').slice(0, 24)
        const admissionKey = explicitId
          ? `acp:id:${explicitId}`
          : `acp:rpc:${String(id)}:${sessionId}:${digest}`
        const admission = journal.admitPrompt({
          key: admissionKey,
          session: sessionId,
          messageId,
          text
        })
        if (admission.duplicate) {
          if (admission.conflict || admission.status === 'failed') {
            fail(-32000, admission.error ?? 'This prompt was already admitted and did not complete.')
            return
          }
          let stored: { stopReason?: string; _meta?: { text?: string }; cursor?: number } | undefined
          if (admission.status === 'completed') {
            stored = admission.result as typeof stored
          } else {
            const inFlight = promptWaiters.get(admissionKey)
            if (!inFlight) {
              fail(-32000, 'This prompt is already running in another process; not starting a duplicate.')
              return
            }
            const answer = await inFlight
            stored = { stopReason: answer.stopReason, _meta: { text: answer.text }, cursor: answer.cursor }
          }
          const result = {
            stopReason: stored?.stopReason ?? 'end_turn',
            _meta: { text: stored?._meta?.text ?? '' }
          }
          if (wantsStream) {
            res.writeHead(200, {
              'content-type': 'text/event-stream',
              'cache-control': 'no-cache',
              connection: 'keep-alive'
            })
            res.flushHeaders?.()
            const cursor = stored?.cursor ?? journal.replay(sessionId, 0).cursor
            writeAcpFrame(res, `id: ${cursor}\nevent: result\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`)
            res.end()
          } else {
            ok(result)
          }
          return
        }
        if (wantsStream) {
          res.writeHead(200, {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache',
            connection: 'keep-alive'
          })
          res.flushHeaders?.()
        }
        const events = (update: Record<string, unknown>): void => {
          if (update.sessionUpdate === 'session_bound') {
            const bound = safeSessionId(update.sessionId)
            const entry = pending.get(messageId)
            if (entry && bound && !targetSessionId && storedSessionExists(bound)) {
              sessionId = bound
              entry.boundSessionId = bound
            }
            return
          }
          const cursor = journal.append(sessionId, update)
          if (wantsStream) writeAcpFrame(res, `id: ${cursor}\nevent: session/update\ndata: ${JSON.stringify({
            jsonrpc: '2.0', method: 'session/update', params: { sessionId, cursor, update }
          })}\n\n`)
        }
        const pendingEntry: { current: PendingEntry | null } = { current: null }
        const reply = new Promise<{ text: string; stopReason: string; cursor: number }>((resolvePromise, reject) => {
          let settled = false
          let timer: NodeJS.Timeout | null = null
          const finish = (value: string, stopReason = 'end_turn'): void => {
            if (settled) return
            settled = true
            if (timer) clearTimeout(timer)
            try {
              const cursor = journal.append(sessionId, { sessionUpdate: 'turn_finished', stopReason, _meta: { text: value } })
              resolvePromise({ text: value, stopReason, cursor })
            } catch (error) { reject(error) }
          }
          const entry: PendingEntry = { chatId: null, acpSessionId: sessionId, events }
          entry.resolve = finish
          entry.cleanup = () => {
            if (timer) clearTimeout(timer)
            settled = true
          }
          pendingEntry.current = entry
          pending.set(messageId, entry)
          timer = setTimeout(() => {
            if (pending.get(messageId) === entry) {
              pending.delete(messageId)
              finish('Timed out waiting for the active chat to finish.', 'refusal')
            }
          }, 5 * 60_000)
        })
        promptWaiters.set(admissionKey, reply)
        void reply.then(
          (answer) => {
            journal.finishPrompt(admissionKey, {
              status: 'completed',
              result: { stopReason: answer.stopReason, _meta: { text: answer.text }, cursor: answer.cursor }
            })
            promptWaiters.delete(admissionKey)
          },
          (error: unknown) => {
            journal.finishPrompt(admissionKey, {
              status: 'failed',
              error: error instanceof Error ? error.message : 'The prompt failed before replying.'
            })
            promptWaiters.delete(admissionKey)
          }
        )
        if (!sendToWindow({
          id: messageId,
          chatId: null,
          text,
          sessionId: targetSessionId,
          stream: true
        })) {
          pending.delete(messageId)
          pendingEntry.current?.cleanup?.()
          journal.finishPrompt(admissionKey, { status: 'failed', error: 'VibeCode2 window is not open.' })
          promptWaiters.delete(admissionKey)
          if (wantsStream) {
            if (!res.writableEnded) res.end()
          } else {
            fail(-32000, 'VibeCode2 window is not open.')
          }
          return
        }
        if (targetSessionId) activeSessionId = targetSessionId
        const answer = await reply
        const result = { stopReason: answer.stopReason, _meta: { text: answer.text } }
        const cursor = answer.cursor
        if (wantsStream) {
          if (!res.writableEnded && !res.destroyed) {
            writeAcpFrame(res, `id: ${cursor}\nevent: result\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`)
            res.end()
          }
        } else {
          ok(result)
        }
        return
      }
      if (method === 'session/cancel') {
        const params = (rpc.params ?? {}) as { sessionId?: unknown }
        let wanted: string | null = null
        if (params.sessionId !== undefined && params.sessionId !== null && params.sessionId !== '') {
          const safe = safeSessionId(params.sessionId)
          if (!safe) {
            fail(-32602, 'session/cancel sessionId must be a plain session id')
            return
          }
          wanted = safe
        }
        let cancelled = 0
        for (const [id, target] of pending) {
          if (!target.acpSessionId) continue
          if (wanted && target.acpSessionId !== wanted && target.boundSessionId !== wanted) continue
          if (!target.cancelling && sendChannel('workspace:remote:cancel', { id })) {
            target.cancelling = true
            target.events?.({ sessionUpdate: 'cancel_requested' })
            cancelled += 1
          }
        }
        if (notification) { res.writeHead(202); res.end() }
        else ok({ cancelled: cancelled > 0 })
        return
      }
      if (method === 'session/close') {
        const params = (rpc.params ?? {}) as { sessionId?: unknown }
        let targetSession: string | null = null
        if (params.sessionId !== undefined && params.sessionId !== null && params.sessionId !== '') {
          const safe = safeSessionId(params.sessionId)
          if (!safe) {
            fail(-32602, 'session/close sessionId must be a plain session id')
            return
          }
          if (safe !== ACP_ACTIVE_SESSION_ID && !storedSessionExists(safe)) {
            fail(-32004, `No such session: ${safe}`)
            return
          }
          targetSession = safe
        }
        const closed = await requestRenderer('workspace:remote:close', { sessionId: targetSession })
        if (!closed.ok) {
          fail(-32000, closed.error ?? 'Could not close that session.')
          return
        }
        let closedRequests = 0
        for (const [id, target] of [...pending]) {
          if (!target.acpSessionId) continue
          if (targetSession && target.acpSessionId !== targetSession && target.boundSessionId !== targetSession) continue
          pending.delete(id)
          target.resolve?.('Session closed.', 'cancelled')
          closedRequests += 1
        }
        if (targetSession && (activeSessionId === targetSession || targetSession === ACP_ACTIVE_SESSION_ID)) {
          activeSessionId = null
        }
        ok({
          closed: true,
          sessionId: targetSession,
          closedRequests,
          stopped: typeof closed.closed === 'number' ? closed.closed : 0
        })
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
        const result = await requestRenderer('workspace:remote:decision', { approvalRequestId: requestId, decision }, 8000)
        if (!result.ok) fail(-32000, result.error ?? 'The decision was not accepted.')
        else ok({ delivered: true, settled: true })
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
        void handleRequest(req, res).catch(() => {
          if (res.headersSent) res.destroy()
          else sendJson(res, 500, { ok: false, error: 'Internal error' })
        })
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
  ipcMain.handle('remote:reply', async (_event, rawId: unknown, rawText: unknown, rawStopReason?: unknown) => {
    const id = typeof rawId === 'string' ? rawId : ''
    const text = typeof rawText === 'string' ? rawText : ''
    const target = pending.get(id)
    if (!target) return false
    pending.delete(id)
    const allowed = new Set(['end_turn', 'max_tokens', 'max_turn_requests', 'refusal', 'cancelled'])
    const requested = typeof rawStopReason === 'string' && allowed.has(rawStopReason) ? rawStopReason : null
    target.resolve?.(text, requested ?? (target.cancelling ? 'cancelled' : 'end_turn'))
    if (target.reply) await target.reply(text)
    else if (target.chatId) await telegramReply(target.chatId, text)
    return true
  })
  ipcMain.handle('remote:control-reply', (_event, rawRequestId: unknown, rawResult: unknown) => {
    const requestId = typeof rawRequestId === 'string' ? rawRequestId : ''
    const settle = controlPending.get(requestId)
    if (!settle || typeof rawResult !== 'object' || rawResult === null) return false
    const raw = rawResult as Record<string, unknown>
    const result: ControlResult = { ok: raw.ok === true }
    const sessionId = safeSessionId(raw.sessionId)
    if (sessionId) result.sessionId = sessionId
    if (typeof raw.title === 'string') result.title = raw.title.slice(0, 300)
    if (typeof raw.projectRoot === 'string') result.projectRoot = raw.projectRoot.slice(0, 1000)
    if (typeof raw.closed === 'number' && Number.isFinite(raw.closed)) result.closed = Math.max(0, Math.floor(raw.closed))
    if (typeof raw.error === 'string') result.error = raw.error.slice(0, 300)
    settle(result)
    return true
  })

  return {
    dispose() {
      stopServer()
      for (const timer of [telegramTimer, discordTimer, slackTimer]) {
        if (timer) clearInterval(timer)
      }
      for (const settle of [...controlPending.values()]) {
        settle({ ok: false, error: 'VibeCode2 is shutting down.', reason: 'window-closed' })
      }
      controlPending.clear()
      for (const entry of pending.values()) entry.cleanup?.()
      pending.clear()
      journal.close()
      ipcMain.removeHandler('remote:status')
      ipcMain.removeHandler('remote:configure')
      ipcMain.removeHandler('remote:event')
      ipcMain.removeHandler('remote:reply')
      ipcMain.removeHandler('remote:control-reply')
    }
  }
}
