import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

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

})
