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
})
