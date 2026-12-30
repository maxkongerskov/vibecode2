import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn),
    removeHandler: (channel: string) => handlers.delete(channel)
  }
}))

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  handlers.clear()
})

describe('engine IPC cloud opt-in', () => {
  it('refuses cloud probe, start and model switch when cloud providers are disabled', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vibecode2-engine-ipc-'))
    dirs.push(dir)
    const { registerEngineIpc } = await import('../src/main/engine-ipc')
    const ipc = registerEngineIpc({
      appPath: process.cwd(),
      clientVersion: '0.0.1',
      storeDir: dir,
      getWindow: () => null,
      allowCloudProviders: () => false
    })
    try {
      const probe = await handlers.get('engine:probe')!({}, { baseURL: 'https://api.openai.com/v1', kind: 'openai' })
      expect(probe).toMatchObject({ ok: false, error: 'Cloud providers are disabled in Settings' })

      const start = await handlers.get('engine:start')!({}, {
        sessionId: 'cloud-chat',
        projectRoot: dir,
        backend: { kind: 'openrouter' },
        model: { id: 'openai/gpt-6.3-astra' },
        permission: 'yolo'
      })
      expect(start).toMatchObject({
        ok: false,
        code: 'unsupported_backend',
        message: 'Cloud providers are disabled in Settings'
      })

      const command = await handlers.get('engine:command')!({}, {
        type: 'model.set',
        chatKey: 'cloud-chat',
        backend: { kind: 'openrouter' },
        model: { id: 'openai/gpt-6.3-astra' }
      })
      expect(command).toMatchObject({
        ok: false,
        code: 'unsupported_backend',
        message: 'Cloud providers are disabled in Settings'
      })
    } finally {
      ipc.dispose()
    }
  })

  it('revokes cloud inference on an already-open cloud chat after access is disabled', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vibecode2-engine-ipc-revoke-'))
    dirs.push(dir)
    let allowed = true
    const { registerEngineIpc } = await import('../src/main/engine-ipc')
    const ipc = registerEngineIpc({
      appPath: process.cwd(),
      clientVersion: '0.0.1',
      storeDir: dir,
      getWindow: () => null,
      allowCloudProviders: () => allowed
    })
    try {
      const start = await handlers.get('engine:start')!({}, {
        sessionId: 'cloud-chat',
        chatKey: 'cloud-chat',
        projectRoot: dir,
        backend: { kind: 'openrouter' },
        model: { id: 'openai/gpt-6.3-astra' },
        permission: 'yolo'
      })
      expect(start).toMatchObject({ ok: true })
      allowed = false
      const message = await handlers.get('engine:command')!({}, {
        type: 'user.message',
        chatKey: 'cloud-chat',
        text: 'hello'
      })
      expect(message).toMatchObject({
        ok: false,
        code: 'unsupported_backend',
        message: 'Cloud providers are disabled in Settings'
      })
      for (const command of [
        { type: 'turn.resume', turnId: '622e45de-fdf8-465b-bd45-ea30d6b19fc4' },
        { type: 'context.compact' }
      ]) {
        expect(await handlers.get('engine:command')!({}, { ...command, chatKey: 'cloud-chat' }))
          .toMatchObject({ ok: false, code: 'unsupported_backend' })
      }
      const close = await handlers.get('engine:command')!({}, { type: 'close', chatKey: 'cloud-chat' })
      expect(close).toMatchObject({ ok: true })
    } finally {
      ipc.dispose()
    }
  })
})
