import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn),
    on: () => undefined,
    removeHandler: (channel: string) => handlers.delete(channel),
    removeAllListeners: () => undefined
  },
  clipboard: { writeText: () => undefined },
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
  shell: { openExternal: async () => undefined }
}))

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try {
      chmodSync(dir, 0o755)
    } catch {
      // ignore
    }
    rmSync(dir, { recursive: true, force: true })
  }
  handlers.clear()
})

describe('workspace IPC persistence faults', () => {
  it('returns false for failed settings/modes writes and succeeds after recovery', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vibecode2-workspace-fault-'))
    dirs.push(dir)
    const { registerWorkspaceIpc } = await import('../src/main/workspace-ipc')
    const ipc = registerWorkspaceIpc({
      storeDir: dir,
      getWindow: () => null
    })
    try {
      const putSettings = handlers.get('workspace:settings:put')!
      const putModes = handlers.get('workspace:modes:set')!
      const settings = {
        backend: { kind: 'ollama' },
        theme: 'light',
        fontScale: 'default',
        modelContext: {},
        sandbox: true,
        allowCloudProviders: false
      }
      const low = JSON.stringify({ think: 'low', verbose: 'standard', focus: false, permission: 'build' })
      const high = JSON.stringify({ think: 'high', verbose: 'standard', focus: false, permission: 'build' })
      expect(putSettings({}, settings)).toBe(true)
      expect(putModes({}, dir, low)).toBe(true)

      chmodSync(dir, 0o555)
      expect(putSettings({}, { ...settings, theme: 'dark' })).toBe(false)
      expect(putModes({}, dir, high)).toBe(false)

      chmodSync(dir, 0o755)
      expect(putSettings({}, { ...settings, theme: 'dark' })).toBe(true)
      expect(putModes({}, dir, high)).toBe(true)
    } finally {
      ipc.dispose()
    }
  })
})
