import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AcpEvents, writeAcpFrame } from '../src/main/acp-events'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn),
    removeHandler: (channel: string) => handlers.delete(channel)
  },
  shell: { openExternal: async () => undefined }
}))

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('local remote API', () => {
  it('pages durable ACP cursors independently after restart and disconnects a saturated reader', () => {
    const root = mkdtempSync(join(tmpdir(), 'acp-events-'))
    const events = new AcpEvents(root)
    try {
      for (let n = 0; n < 130; n++) events.append('parent', { n })
      events.close()
      expect(events.append('fork', { n: 9 })).toBe(1)
      expect(events.replay('fork', 1).events).toEqual([])
      const first = events.replay('parent', 0)
      expect(first).toMatchObject({ cursor: 128, hasMore: true })
      expect(events.replay('parent', 0)).toEqual(first)
      expect(events.replay('parent', first.cursor).events.map(e => e.cursor)).toEqual([129, 130])
      const reader = { writableLength: 256 * 1024, destroy: vi.fn(), write: vi.fn() }
      writeAcpFrame(reader as never, 'blocked')
      expect(reader.destroy).toHaveBeenCalledOnce()
      expect(reader.write).not.toHaveBeenCalled()
    } finally { events.close(); rmSync(root, { recursive: true, force: true }) }
  })
  it('serves health, enforces the bearer token and forwards authorized messages', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vibecode2-remote-'))
    dirs.push(dir)
    const { registerRemoteIpc } = await import('../src/main/remote-ipc')
    const messages: unknown[] = []
    const win = { isDestroyed: () => false, webContents: { send: (_channel: string, payload: unknown) => messages.push(payload) } }
    const ipc = registerRemoteIpc({ storeDir: dir, getWindow: () => win as never })
    const port = await freePort()
    const token = 'test-token-0123456789abcdef'
    const configure = handlers.get('remote:configure')!
    const status = configure({} as never, { enabled: true, port, token, telegramBotToken: '', telegramChatId: '' }) as { enabled: boolean; port: number }
    expect(status.enabled).toBe(true)
    let running = false
    for (let attempt = 0; attempt < 40 && !running; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25))
      running = Boolean((handlers.get('remote:status')!({} as never) as { running: boolean }).running)
    }
    expect(running).toBe(true)
    const health = await fetch(`http://127.0.0.1:${port}/health`)
    expect(health.status).toBe(200)
    expect(await health.json()).toMatchObject({ ok: true, app: 'VibeCode2' })
    writeFileSync(join(dir, 'sessions.json'), JSON.stringify({ version: 1, sessions: [{ id: 's1' }, { id: 's2' }] }))
    writeFileSync(join(dir, 'projects.json'), JSON.stringify({ version: 1, projects: [{ id: 'p1' }] }))
    const statusDenied = await fetch(`http://127.0.0.1:${port}/status`)
    expect(statusDenied.status).toBe(401)
    const statusResponse = await fetch(`http://127.0.0.1:${port}/status`, {
      headers: { authorization: `Bearer ${token}` }
    })
    expect(statusResponse.status).toBe(200)
    const statusBody = (await statusResponse.json()) as Record<string, unknown>
    expect(statusBody).toMatchObject({
      ok: true,
      app: 'VibeCode2',
      counts: { sessions: 2, projects: 1 },
      channels: { telegram: false, discord: false, slack: false },
      pendingRequests: 0
    })
    expect(JSON.stringify(statusBody)).not.toContain(token)
    const denied = await fetch(`http://127.0.0.1:${port}/api/message`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello' })
    })
    expect(denied.status).toBe(401)
    const accepted = await fetch(`http://127.0.0.1:${port}/api/message`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: 'hello from API' })
    })
    expect(accepted.status).toBe(202)
    expect(messages).toEqual([expect.objectContaining({ text: 'hello from API', chatId: null })])
    configure({} as never, { enabled: false })
    ipc.dispose()
  })

  it('polls Telegram updates, respects the allowed chat and relays replies', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vibecode2-telegram-'))
    dirs.push(dir)
    const { registerRemoteIpc } = await import('../src/main/remote-ipc')
    const messages: Array<{ id: string; chatId: string | null; text: string }> = []
    const sent: Array<{ url: string; body: unknown }> = []
    let updatesServed = 0
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('/getUpdates')) {
        updatesServed += 1
        const result = updatesServed === 1
          ? [
              { update_id: 10, message: { chat: { id: 42 }, text: 'hello from telegram' } },
              { update_id: 11, message: { chat: { id: 99 }, text: 'blocked chat' } }
            ]
          : []
        return new Response(JSON.stringify({ ok: true, result }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url.includes('/sendMessage')) {
        sent.push({ url, body: JSON.parse(String(init?.body ?? '{}')) })
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response('not found', { status: 404 })
    })
    const win = {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, payload: { id: string; chatId: string | null; text: string }) => {
          if (channel === 'workspace:remote:message') messages.push(payload)
        }
      }
    }
    const ipc = registerRemoteIpc({ storeDir: dir, getWindow: () => win as never, pollIntervalMs: 25 })
    const port = await freePort()
    handlers.get('remote:configure')!({} as never, {
      enabled: true,
      port,
      token: 'telegram-test-token-0123456789',
      telegramBotToken: '123:abc',
      telegramChatId: '42'
    })
    const started = Date.now()
    while (messages.length === 0 && Date.now() - started < 4000) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ chatId: '42', text: 'hello from telegram' })
    const replied = await handlers.get('remote:reply')!({} as never, messages[0].id, 'assistant reply')
    expect(replied).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.body).toEqual({ chat_id: '42', text: 'assistant reply' })
    handlers.get('remote:configure')!({} as never, { enabled: false })
    fetchSpy.mockRestore()
    ipc.dispose()
  })
  it('serves the ACP JSON-RPC bridge with bearer auth and returns the active chat reply', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vibecode2-acp-'))
    dirs.push(dir)
    const { registerRemoteIpc } = await import('../src/main/remote-ipc')
    const messages: Array<{ id: string; text: string }> = []
    const win = {
      isDestroyed: () => false,
      webContents: { send: (channel: string, payload: { id: string; text: string }) => { if (channel === 'workspace:remote:message') messages.push(payload) } }
    }
    const ipc = registerRemoteIpc({ storeDir: dir, getWindow: () => win as never })
    const port = await freePort()
    const token = 'acp-test-token-0123456789'
    handlers.get('remote:configure')!({} as never, { enabled: true, port, token })
    let running = false
    for (let attempt = 0; attempt < 40 && !running; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25))
      running = Boolean((handlers.get('remote:status')!({} as never) as { running: boolean }).running)
    }
    expect(running).toBe(true)
    const call = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(`http://127.0.0.1:${port}/acp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body)
      })
    expect((await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })).status).toBe(401)
    const init = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { authorization: `Bearer ${token}` })
    expect(await init.json()).toMatchObject({ jsonrpc: '2.0', id: 1, result: { protocolVersion: 1 } })
    const session = await call({ jsonrpc: '2.0', id: 2, method: 'session/new', params: { cwd: dir, mcpServers: [] } }, { authorization: `Bearer ${token}` })
    expect(await session.json()).toMatchObject({ id: 2, result: { sessionId: 'vibecode2-active' } })
    const promptPromise = call({
      jsonrpc: '2.0',
      id: 3,
      method: 'session/prompt',
      params: { sessionId: 'vibecode2-active', prompt: [{ type: 'text', text: 'hello over ACP' }] }
    }, { authorization: `Bearer ${token}` })
    const started = Date.now()
    while (messages.length === 0 && Date.now() - started < 2000) await new Promise((resolve) => setTimeout(resolve, 15))
    expect(messages[0]?.text).toBe('hello over ACP')
    await handlers.get('remote:reply')!({} as never, messages[0]!.id, 'hello from VibeCode2')
    const reply = await promptPromise
    expect(await reply.json()).toMatchObject({
      jsonrpc: '2.0',
      id: 3,
      result: { stopReason: 'end_turn', _meta: { text: 'hello from VibeCode2' } }
    })
    const unknown = await call({ jsonrpc: '2.0', id: 4, method: 'nope', params: {} }, { authorization: `Bearer ${token}` })
    expect(await unknown.json()).toMatchObject({ id: 4, error: { code: -32601 } })
    handlers.get('remote:configure')!({} as never, { enabled: false })
    ipc.dispose()
  })

  it('streams ACP session updates, supports cancel/approval forwarding and lists stored sessions', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vibecode2-acp-stream-'))
    dirs.push(dir)
    writeFileSync(
      join(dir, 'sessions.json'),
      JSON.stringify({
        version: 1,
        sessions: [
          { id: 's-one', title: 'Alpha chat', projectRoot: '/tmp/alpha', workdir: '/tmp/alpha' }
        ]
      })
    )
    const { registerRemoteIpc } = await import('../src/main/remote-ipc')
    const messages: Array<{ id: string; text: string; stream?: boolean }> = []
    const channels: Array<{ channel: string; payload: unknown }> = []
    const win = {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, payload: { id: string; text: string; stream?: boolean }) => {
          channels.push({ channel, payload })
          if (channel === 'workspace:remote:message') messages.push(payload)
        }
      }
    }
    const ipc = registerRemoteIpc({ storeDir: dir, getWindow: () => win as never })
    const port = await freePort()
    const token = 'acp-stream-token-0123456789'
    handlers.get('remote:configure')!({} as never, { enabled: true, port, token })
    let running = false
    for (let attempt = 0; attempt < 40 && !running; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25))
      running = Boolean((handlers.get('remote:status')!({} as never) as { running: boolean }).running)
    }
    expect(running).toBe(true)
    const call = (body: unknown, accept = 'application/json') =>
      fetch(`http://127.0.0.1:${port}/acp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept, authorization: `Bearer ${token}` },
        body: JSON.stringify(body)
      })

    const listed = await call({ jsonrpc: '2.0', id: 1, method: 'session/list', params: {} })
    expect(await listed.json()).toMatchObject({
      id: 1,
      result: { sessions: [{ sessionId: 's-one', title: 'Alpha chat', projectRoot: '/tmp/alpha' }] }
    })

    const streaming = await call({
      jsonrpc: '2.0',
      id: 2,
      method: 'session/prompt',
      params: { sessionId: 'vibecode2-active', prompt: [{ type: 'text', text: 'stream please' }] }
    }, 'text/event-stream')
    expect(streaming.status).toBe(200)
    expect(streaming.headers.get('content-type')).toContain('text/event-stream')
    const started = Date.now()
    while (messages.length === 0 && Date.now() - started < 2000) await new Promise((resolve) => setTimeout(resolve, 15))
    expect(messages[0]).toMatchObject({ text: 'stream please', stream: true })
    const messageId = messages[0]!.id
    expect(handlers.get('remote:event')!({} as never, messageId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'live chunk' }
    })).toBe(true)
    await handlers.get('remote:reply')!({} as never, messageId, 'stream final')
    const streamText = await streaming.text()
    expect(streamText).toContain('event: session/update')
    expect(streamText).toContain('"sessionUpdate":"agent_message_chunk"')
    expect(streamText).toContain('"text":"live chunk"')
    expect(streamText).toContain('event: result')
    expect(streamText).toContain('"text":"stream final"')

    // session/cancel routes back to the renderer request; session/approval forwards decisions.
    const cancelPrompt = call({
      jsonrpc: '2.0',
      id: 3,
      method: 'session/prompt',
      params: { sessionId: 'vibecode2-active', prompt: [{ type: 'text', text: 'long task' }] }
    })
    const beforeCancel = messages.length
    const waitStarted = Date.now()
    while (messages.length === beforeCancel && Date.now() - waitStarted < 2000) await new Promise((resolve) => setTimeout(resolve, 15))
    const cancel = await call({ jsonrpc: '2.0', id: 4, method: 'session/cancel', params: { sessionId: 'vibecode2-active' } })
    expect(await cancel.json()).toMatchObject({ id: 4, result: { cancelled: true } })
    expect(channels.some((entry) => entry.channel === 'workspace:remote:cancel')).toBe(true)
    await handlers.get('remote:reply')!({} as never, messages[messages.length - 1]!.id, 'cancelled')
    await cancelPrompt

    const approval = call({
      jsonrpc: '2.0',
      id: 5,
      method: 'session/approval',
      params: { requestId: 'req-1', decision: 'once' }
    })
    const decisionStarted = Date.now()
    while (!channels.some((entry) => entry.channel === 'workspace:remote:decision') && Date.now() - decisionStarted < 2000) {
      await new Promise((resolve) => setTimeout(resolve, 15))
    }
    const decisionRequest = channels.find((entry) => entry.channel === 'workspace:remote:decision')?.payload as {
      requestId: string; approvalRequestId: string; decision: string
    }
    expect(decisionRequest).toMatchObject({ approvalRequestId: 'req-1', decision: 'once' })
    await handlers.get('remote:control-reply')!({} as never, decisionRequest.requestId, { ok: true })
    expect(await (await approval).json()).toMatchObject({ id: 5, result: { delivered: true, settled: true } })

    const rejected = call({
      jsonrpc: '2.0',
      id: 6,
      method: 'session/approval',
      params: { requestId: 'missing', decision: 'deny' }
    })
    const rejectedStarted = Date.now()
    let rejectedDecision: { requestId: string; approvalRequestId: string; decision: string } | undefined
    while (!rejectedDecision && Date.now() - rejectedStarted < 2000) {
      const decisions = channels.filter((entry) => entry.channel === 'workspace:remote:decision')
      rejectedDecision = decisions[1]?.payload as typeof rejectedDecision
      if (!rejectedDecision) await new Promise((resolve) => setTimeout(resolve, 15))
    }
    expect(rejectedDecision).toMatchObject({ approvalRequestId: 'missing', decision: 'deny' })
    await handlers.get('remote:control-reply')!({} as never, rejectedDecision!.requestId, {
      ok: false,
      error: 'No pending approval or patch matches that requestId.'
    })
    expect(await (await rejected).json()).toMatchObject({ id: 6, error: { message: 'No pending approval or patch matches that requestId.' } })

    handlers.get('remote:configure')!({} as never, { enabled: false })
    ipc.dispose()
  })

  it('supports ACP/session lifecycle: new, load/resume, targeted prompt, close, status and safe validation', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vibecode2-acp-lifecycle-'))
    dirs.push(dir)
    writeFileSync(
      join(dir, 'sessions.json'),
      JSON.stringify({
        version: 1,
        sessions: [
          { id: 's-one', title: 'Alpha chat', projectRoot: '/tmp/alpha', updatedAt: 111, turns: 2 },
          { id: 's-two', title: 'Beta chat', projectRoot: '/tmp/beta', updatedAt: 222, turns: 1 }
        ]
      })
    )
    const { registerRemoteIpc } = await import('../src/main/remote-ipc')
    const channels: Array<{ channel: string; payload: Record<string, unknown> }> = []
    const messages: Array<{ id: string; text: string; sessionId: string | null; stream?: boolean }> = []
    let selectResult: (payload: Record<string, unknown>) => Record<string, unknown> = (payload) => ({
      ok: true,
      sessionId: payload.sessionId,
      title: 'Alpha chat',
      projectRoot: '/tmp/alpha'
    })
    const win = {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, payload: Record<string, unknown>) => {
          channels.push({ channel, payload })
          if (channel === 'workspace:remote:message') {
            messages.push(payload as never)
            return
          }
          if (channel === 'workspace:remote:select' || channel === 'workspace:remote:new' || channel === 'workspace:remote:close') {
            const result =
              channel === 'workspace:remote:select'
                ? selectResult(payload)
                : channel === 'workspace:remote:new'
                  ? { ok: true, sessionId: 's-new', title: 'New chat', projectRoot: '/tmp/alpha' }
                  : { ok: true, closed: 1 }
            handlers.get('remote:control-reply')!({} as never, payload.requestId, result)
          }
        }
      }
    }
    const ipc = registerRemoteIpc({ storeDir: dir, getWindow: () => win as never })
    const port = await freePort()
    const token = 'acp-lifecycle-token-0123456789'
    handlers.get('remote:configure')!({} as never, { enabled: true, port, token })
    let running = false
    for (let attempt = 0; attempt < 40 && !running; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25))
      running = Boolean((handlers.get('remote:status')!({} as never) as { running: boolean }).running)
    }
    expect(running).toBe(true)
    const call = (body: unknown, accept = 'application/json', auth = `Bearer ${token}`) =>
      fetch(`http://127.0.0.1:${port}/acp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept, authorization: auth },
        body: JSON.stringify(body)
      })
    const statusCall = (auth?: string) =>
      fetch(`http://127.0.0.1:${port}/api/status`, {
        headers: auth ? { authorization: auth } : {}
      })

    // /health stays authless and carries no secrets; /api/status requires the bearer token.
    const health = await fetch(`http://127.0.0.1:${port}/health`)
    expect(health.status).toBe(200)
    const healthText = await health.text()
    expect(healthText).not.toContain(token)
    expect((await statusCall()).status).toBe(401)
    expect((await statusCall('Bearer wrong-token-0123456789')).status).toBe(401)
    expect((await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, 'application/json', 'Bearer wrong-token-0123456789')).status).toBe(401)
    expect(channels).toHaveLength(0)

    const init = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    expect(await init.json()).toMatchObject({
      result: {
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: true,
          sessionCapabilities: { list: true, resume: true, close: true }
        }
      }
    })

    // session/load validates ids before touching the renderer and rejects paths/unknown sessions.
    const loadPath = await call({ jsonrpc: '2.0', id: 2, method: 'session/load', params: { sessionId: '../etc/passwd' } })
    expect(await loadPath.json()).toMatchObject({ id: 2, error: { code: -32602 } })
    expect(channels.some((entry) => entry.channel === 'workspace:remote:select')).toBe(false)
    const loadMissing = await call({ jsonrpc: '2.0', id: 3, method: 'session/load', params: { sessionId: 's-missing' } })
    expect(await loadMissing.json()).toMatchObject({ id: 3, error: { code: -32004 } })
    const loaded = await call({ jsonrpc: '2.0', id: 4, method: 'session/load', params: { sessionId: 's-one' } })
    expect(await loaded.json()).toMatchObject({
      id: 4,
      result: { sessionId: 's-one', title: 'Alpha chat', projectRoot: '/tmp/alpha' }
    })
    expect(channels.find((entry) => entry.channel === 'workspace:remote:select')?.payload).toMatchObject({ sessionId: 's-one' })

    // resume is an alias for load, and the renderer can honestly report a missing chat.
    const resumed = await call({ jsonrpc: '2.0', id: 5, method: 'session/resume', params: { sessionId: 's-two' } })
    expect(await resumed.json()).toMatchObject({ id: 5, result: { sessionId: 's-two' } })
    selectResult = () => ({ ok: false, error: 'No such chat.' })
    const gone = await call({ jsonrpc: '2.0', id: 6, method: 'session/load', params: { sessionId: 's-one' } })
    expect(await gone.json()).toMatchObject({ id: 6, error: { code: -32004, message: 'No such chat.' } })
    selectResult = (payload) => ({ ok: true, sessionId: payload.sessionId, title: 'Beta chat', projectRoot: '/tmp/beta' })

    // session/new creates a real stored chat through the renderer when supported.
    const created = await call({ jsonrpc: '2.0', id: 7, method: 'session/new', params: { cwd: '/etc', mcpServers: [] } })
    expect(await created.json()).toMatchObject({ id: 7, result: { sessionId: 's-new', title: 'New chat', projectRoot: '/tmp/alpha' } })
    expect(channels.find((entry) => entry.channel === 'workspace:remote:new')?.payload).toMatchObject({})

    const status = await statusCall(`Bearer ${token}`)
    expect(status.status).toBe(200)
    const statusJson = (await status.json()) as Record<string, unknown>
    expect(statusJson).toMatchObject({
      ok: true,
      running: true,
      activeSessionId: 's-new',
      activeSession: null,
      pendingRequests: 0
    })
    expect(JSON.stringify(statusJson)).not.toContain(token)

    // Prompt targeting a stored session forwards that exact id (never an arbitrary path).
    const badPrompt = await call({
      jsonrpc: '2.0',
      id: 8,
      method: 'session/prompt',
      params: { sessionId: '../../secret', prompt: [{ type: 'text', text: 'nope' }] }
    })
    expect(await badPrompt.json()).toMatchObject({ id: 8, error: { code: -32602 } })
    const missingPrompt = await call({
      jsonrpc: '2.0',
      id: 9,
      method: 'session/prompt',
      params: { sessionId: 's-missing', prompt: [{ type: 'text', text: 'nope' }] }
    })
    expect(await missingPrompt.json()).toMatchObject({ id: 9, error: { code: -32004 } })
    expect(messages).toHaveLength(0)

    const targeted = call({
      jsonrpc: '2.0',
      id: 10,
      method: 'session/prompt',
      params: { sessionId: 's-one', prompt: [{ type: 'text', text: 'target alpha' }] }
    })
    const started = Date.now()
    while (messages.length === 0 && Date.now() - started < 2000) await new Promise((resolve) => setTimeout(resolve, 15))
    expect(messages[0]).toMatchObject({ text: 'target alpha', sessionId: 's-one' })
    const update = (sessionUpdate: string) => handlers.get('remote:event')!({}, messages[0]!.id, { sessionUpdate, approvalId: 'a' })
    update('approval_requested')
    const replay = async (cursor: number, method = 'session/replay') =>
      (await (await call({ jsonrpc: '2.0', id: 101, method, params: { sessionId: 's-one', cursor } })).json()).result
    expect(await replay(0, 'session/resume')).toMatchObject({ cursor: 1, events: [{ cursor: 1, update: { sessionUpdate: 'approval_requested' } }] })
    expect((await replay(1)).events).toEqual([])
    update('approval_settled')
    expect(await handlers.get('remote:reply')!({} as never, messages[0]!.id, 'alpha reply')).toBe(true)
    expect(await (await targeted).json()).toMatchObject({
      id: 10,
      result: { stopReason: 'end_turn', _meta: { text: 'alpha reply' } }
    })
    const statusAfterLoad = (await (await statusCall(`Bearer ${token}`)).json()) as Record<string, unknown>
    expect((await replay(1)).events).toMatchObject([
      { cursor: 2, update: { sessionUpdate: 'approval_settled' } }, { cursor: 3, update: { sessionUpdate: 'turn_finished' } }
    ])
    const fork = await call({ jsonrpc: '2.0', id: 102, method: 'session/fork', params: { sessionId: 's-one' } })
    expect(await fork.json()).toMatchObject({ result: { parentSessionId: 's-one', sessionId: 's-new', cursor: 0 } })
    expect(channels.some(c => c.channel === 'workspace:remote:new' && c.payload.forkFrom === 's-one')).toBe(true)
    expect(statusAfterLoad).toMatchObject({
      activeSessionId: 's-one',
      activeSession: { sessionId: 's-one', title: 'Alpha chat', projectRoot: '/tmp/alpha' }
    })

    // Closing a session stops the renderer work and resolves the pending prompt as cancelled.
    const pendingPrompt = call({
      jsonrpc: '2.0',
      id: 11,
      method: 'session/prompt',
      params: { sessionId: 's-one', prompt: [{ type: 'text', text: 'long thing' }] }
    })
    const beforePending = messages.length
    const waitPending = Date.now()
    while (messages.length === beforePending && Date.now() - waitPending < 2000) await new Promise((resolve) => setTimeout(resolve, 15))
    expect(messages[messages.length - 1]).toMatchObject({ sessionId: 's-one', text: 'long thing' })
    const pendingStatus = (await (await statusCall(`Bearer ${token}`)).json()) as Record<string, unknown>
    expect(pendingStatus).toMatchObject({ pendingRequests: 1, pendingSessionIds: ['s-one'] })
    await call({ jsonrpc: '2.0', id: 103, method: 'session/cancel', params: { sessionId: 's-one' } })
    expect((await replay(3)).events).toMatchObject([{ cursor: 4, update: { sessionUpdate: 'cancel_requested' } }])

    const closeBad = await call({ jsonrpc: '2.0', id: 12, method: 'session/close', params: { sessionId: '/tmp/alpha' } })
    expect(await closeBad.json()).toMatchObject({ id: 12, error: { code: -32602 } })
    const closeMissing = await call({ jsonrpc: '2.0', id: 13, method: 'session/close', params: { sessionId: 's-missing' } })
    expect(await closeMissing.json()).toMatchObject({ id: 13, error: { code: -32004 } })
    const closed = await call({ jsonrpc: '2.0', id: 14, method: 'session/close', params: { sessionId: 's-one' } })
    expect(await closed.json()).toMatchObject({
      id: 14,
      result: { closed: true, sessionId: 's-one', closedRequests: 1, stopped: 1 }
    })
    expect(channels.find((entry) => entry.channel === 'workspace:remote:close')?.payload).toMatchObject({ sessionId: 's-one' })
    expect(await (await pendingPrompt).json()).toMatchObject({
      id: 11,
      result: { stopReason: 'cancelled', _meta: { text: 'Session closed.' } }
    })
    const statusAfterClose = (await (await statusCall(`Bearer ${token}`)).json()) as Record<string, unknown>
    expect(statusAfterClose).toMatchObject({ activeSessionId: null, pendingRequests: 0 })

    // /api/message validates explicit session targets too.
    const badMessage = await fetch(`http://127.0.0.1:${port}/api/message`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: 'hi', sessionId: '../escape' })
    })
    expect(badMessage.status).toBe(400)
    const missingMessage = await fetch(`http://127.0.0.1:${port}/api/message`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: 'hi', sessionId: 's-missing' })
    })
    expect(missingMessage.status).toBe(404)
    const targetedMessage = await fetch(`http://127.0.0.1:${port}/api/message`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: 'hi beta', sessionId: 's-two' })
    })
    expect(targetedMessage.status).toBe(202)
    expect(messages[messages.length - 1]).toMatchObject({ text: 'hi beta', sessionId: 's-two' })

    handlers.get('remote:configure')!({} as never, { enabled: false })
    ipc.dispose()
  })

  it('polls Discord and Slack channels, filters bots and relays replies to each transport', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vibecode2-chat-bots-'))
    dirs.push(dir)
    const { registerRemoteIpc } = await import('../src/main/remote-ipc')
    const messages: Array<{ id: string; text: string; chatId: string | null }> = []
    const discordSent: unknown[] = []
    const slackSent: string[] = []
    let discordGets = 0
    let slackGets = 0
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const method = init?.method ?? 'GET'
      if (url.includes('discord.com/api/v10/channels/C-DISCORD/messages')) {
        if (method === 'POST') {
          discordSent.push(JSON.parse(String(init?.body ?? '{}')))
          return new Response(JSON.stringify({ id: '99' }), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        discordGets += 1
        const result = discordGets === 1
          ? [
              { id: '10', content: 'discord hi', author: { bot: false } },
              { id: '11', content: 'from a bot', author: { bot: true } }
            ]
          : []
        return new Response(JSON.stringify(result), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url.includes('slack.com/api/conversations.history')) {
        slackGets += 1
        const result = slackGets === 1
          ? {
              ok: true,
              messages: [
                { ts: '100.1', text: 'slack hi', user: 'U1' },
                { ts: '100.0', text: 'bot message', bot_id: 'B1' }
              ]
            }
          : { ok: true, messages: [] }
        return new Response(JSON.stringify(result), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url.includes('slack.com/api/chat.postMessage')) {
        slackSent.push(String(init?.body ?? ''))
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response('not found', { status: 404 })
    })
    const win = {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, payload: { id: string; chatId: string | null; text: string }) => {
          if (channel === 'workspace:remote:message') messages.push(payload)
        }
      }
    }
    const ipc = registerRemoteIpc({ storeDir: dir, getWindow: () => win as never, pollIntervalMs: 25 })
    const port = await freePort()
    const status = handlers.get('remote:configure')!({} as never, {
      enabled: true,
      port,
      token: 'chat-bots-token-0123456789',
      telegramBotToken: '',
      telegramChatId: '',
      discordBotToken: 'discord-secret',
      discordChannelId: 'C-DISCORD',
      slackBotToken: 'xoxb-slack-secret',
      slackChannelId: 'C-SLACK'
    }) as { hasDiscordToken: boolean; discordChannelId: string; hasSlackToken: boolean; slackChannelId: string }
    expect(status).toMatchObject({
      hasDiscordToken: true,
      discordChannelId: 'C-DISCORD',
      hasSlackToken: true,
      slackChannelId: 'C-SLACK'
    })
    const started = Date.now()
    while (messages.length < 2 && Date.now() - started < 4000) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(messages.map((message) => message.text).sort()).toEqual(['discord hi', 'slack hi'])
    const discordMessage = messages.find((message) => message.text === 'discord hi')!
    const slackMessage = messages.find((message) => message.text === 'slack hi')!
    expect(await handlers.get('remote:reply')!({} as never, discordMessage.id, 'discord reply')).toBe(true)
    expect(await handlers.get('remote:reply')!({} as never, slackMessage.id, 'slack reply')).toBe(true)
    expect(discordSent).toEqual([{ content: 'discord reply' }])
    expect(slackSent.map((body) => Object.fromEntries(new URLSearchParams(body)))).toEqual([
      { channel: 'C-SLACK', text: 'slack reply' }
    ])
    handlers.get('remote:configure')!({} as never, { enabled: false })
    fetchSpy.mockRestore()
    ipc.dispose()
  })


  it('admits ACP/API prompts idempotently: retries do not duplicate turns and completed results replay', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vibecode2-idempotent-'))
    dirs.push(dir)
    const { registerRemoteIpc } = await import('../src/main/remote-ipc')
    const messages: Array<{ id: string; text: string }> = []
    const win = {
      isDestroyed: () => false,
      webContents: { send: (channel: string, payload: { id: string; text: string }) => { if (channel === 'workspace:remote:message') messages.push(payload) } }
    }
    const ipc = registerRemoteIpc({ storeDir: dir, getWindow: () => win as never })
    const port = await freePort()
    const token = 'idempotent-token-0123456789'
    handlers.get('remote:configure')!({} as never, { enabled: true, port, token })
    let running = false
    for (let attempt = 0; attempt < 40 && !running; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25))
      running = Boolean((handlers.get('remote:status')!({} as never) as { running: boolean }).running)
    }
    expect(running).toBe(true)
    const apiPost = (body: unknown, key: string) =>
      fetch(`http://127.0.0.1:${port}/api/message`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'idempotency-key': key },
        body: JSON.stringify(body)
      })
    const firstApi = await apiPost({ text: 'idempotent api message' }, 'api-key-1')
    const secondApi = await apiPost({ text: 'idempotent api message' }, 'api-key-1')
    expect(firstApi.status).toBe(202)
    expect(secondApi.status).toBe(202)
    expect(await secondApi.json()).toMatchObject({ ok: true, duplicate: true })
    expect(messages.filter((entry) => entry.text === 'idempotent api message')).toHaveLength(1)

    const call = (body: unknown) =>
      fetch(`http://127.0.0.1:${port}/acp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body)
      })
    const prompt = (rpcId: number, messageId: string, text = 'acp idempotent') =>
      call({
        jsonrpc: '2.0',
        id: rpcId,
        method: 'session/prompt',
        params: { sessionId: 'vibecode2-active', messageId, prompt: [{ type: 'text', text }] }
      })
    const first = prompt(10, 'acp-key-1')
    const started = Date.now()
    while (!messages.some((entry) => entry.text === 'acp idempotent') && Date.now() - started < 2000) {
      await new Promise((resolve) => setTimeout(resolve, 15))
    }
    expect(messages.filter((entry) => entry.text === 'acp idempotent')).toHaveLength(1)
    const duplicateWhileRunning = prompt(11, 'acp-key-1')
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(messages.filter((entry) => entry.text === 'acp idempotent')).toHaveLength(1)
    const message = messages.find((entry) => entry.text === 'acp idempotent')!
    await handlers.get('remote:reply')!({} as never, message.id, 'idempotent reply')
    const firstJson = await (await first).json()
    const duplicateJson = await (await duplicateWhileRunning).json()
    expect(firstJson).toMatchObject({ id: 10, result: { stopReason: 'end_turn', _meta: { text: 'idempotent reply' } } })
    expect(duplicateJson).toMatchObject({ id: 11, result: { stopReason: 'end_turn', _meta: { text: 'idempotent reply' } } })
    const replay = await prompt(12, 'acp-key-1')
    expect(await replay.json()).toMatchObject({
      id: 12,
      result: { stopReason: 'end_turn', _meta: { text: 'idempotent reply' } }
    })
    expect(messages.filter((entry) => entry.text === 'acp idempotent')).toHaveLength(1)
    const conflict = await prompt(13, 'acp-key-1', 'different text with same id')
    expect(await conflict.json()).toMatchObject({ id: 13, error: { code: -32000 } })
    handlers.get('remote:configure')!({} as never, { enabled: false })
    ipc.dispose()
  })
})
