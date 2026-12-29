import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
})

const FAKE_SERVER = `const readline = require('node:readline')
const rl = readline.createInterface({ input: process.stdin })
let polls = 0
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n')
rl.on('line', (line) => {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  if (msg.method === 'initialize') return send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } })
  if (msg.method === 'tools/call') {
    if (msg.params.name === 'slow') return send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'sync result' }] } })
    if (msg.params.name === 'cancelme') {
      send({ jsonrpc: '2.0', id: msg.id, result: { task: { taskId: 't-cancel', status: 'working' } } })
      return
    }
    return send({ jsonrpc: '2.0', id: msg.id, result: { task: { taskId: 't1', status: 'working', statusMessage: 'queued' } } })
  }
  if (msg.method === 'tasks/get') {
    polls += 1
    if (msg.params.taskId === 't-cancel') return send({ jsonrpc: '2.0', id: msg.id, result: { taskId: 't-cancel', status: 'working' } })
    if (polls === 1) return send({ jsonrpc: '2.0', id: msg.id, result: { taskId: 't1', status: 'working', progress: 0.5, statusMessage: 'halfway' } })
    return send({ jsonrpc: '2.0', id: msg.id, result: { taskId: 't1', status: 'completed' } })
  }
  if (msg.method === 'tasks/result') return send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'task finished' }] } })
  if (msg.method === 'tasks/cancel') {
    send({ jsonrpc: '2.0', id: msg.id, result: {} })
    return
  }
  if (msg.id !== undefined) send({ jsonrpc: '2.0', id: msg.id, error: { message: 'unknown method ' + msg.method } })
})
`

async function waitFor(fn: () => boolean, timeoutMs = 5000): Promise<void> {
  const started = Date.now()
  while (!fn()) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting')
    await new Promise((resolve) => setTimeout(resolve, 30))
  }
}

describe('MCP long-running tasks', () => {
  it('polls a stdio task to completion, shows progress and returns sync tool results', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vibecode2-mcp-task-'))
    dirs.push(dir)
    const script = join(dir, 'server.cjs')
    writeFileSync(script, FAKE_SERVER)
    const { registerMcpTaskIpc } = await import('../src/main/mcp-tasks')
    const updates: Array<{ id: string; status: string; progress?: number; result?: string }> = []
    const win = { isDestroyed: () => false, webContents: { send: (_channel: string, payload: never) => updates.push(payload) } }
    const ipc = registerMcpTaskIpc({ getWindow: () => win as never })
    const server = { id: 'fake', transport: 'stdio', command: process.execPath, args: [script], enabled: true }
    const started = (await handlers.get('mcp:task:start')!({} as never, server, 'long', { prompt: 'go' })) as { ok: boolean; task?: { id: string } }
    expect(started.ok).toBe(true)
    const id = started.task!.id
    await waitFor(() => {
      const task = (handlers.get('mcp:task:list')!({} as never) as Array<{ id: string; status: string }>).find((entry) => entry.id === id)
      return task?.status === 'completed'
    })
    const list = handlers.get('mcp:task:list')!({} as never) as Array<{ id: string; status: string; result?: string; progress?: number }>
    expect(list[0]).toMatchObject({ status: 'completed', result: 'task finished', progress: 1 })
    expect(updates.some((entry) => entry.status === 'running')).toBe(true)

    const sync = (await handlers.get('mcp:task:start')!({} as never, server, 'slow', {})) as { ok: boolean; task?: { status: string; result?: string } }
    expect(sync.ok).toBe(true)
    expect(sync.task?.status).toBe('completed')
    expect(sync.task?.result).toBe('sync result')

    const cancelStart = (await handlers.get('mcp:task:start')!({} as never, server, 'cancelme', {})) as { ok: boolean; task?: { id: string; status: string } }
    expect(cancelStart.ok).toBe(true)
    const cancelled = handlers.get('mcp:task:cancel')!({} as never, cancelStart.task!.id)
    expect(cancelled).toBe(true)
    await waitFor(() => {
      const task = (handlers.get('mcp:task:list')!({} as never) as Array<{ id: string; status: string }>).find((entry) => entry.id === cancelStart.task!.id)
      return task?.status === 'cancelled'
    })
    ipc.dispose()
  })
})
