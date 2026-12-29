// Long-running MCP tool tasks (tasks/get · tasks/result · tasks/cancel) for Settings → MCP.
// Supports stdio servers and streamable-HTTP servers. The engine sidecar keeps its own MCP
// connection; this runner lets the desk start, watch and cancel task-capable tools directly.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { ipcMain, type BrowserWindow } from 'electron'

export type McpTaskStatus = 'running' | 'completed' | 'failed' | 'cancelled'

export interface McpTaskServer {
  id: string
  transport: 'stdio' | 'http' | 'sse'
  command?: string
  args?: string[]
  url?: string
  env?: { name: string; value: string }[]
}

export interface McpTaskRecord {
  id: string
  serverId: string
  tool: string
  status: McpTaskStatus
  taskId?: string
  progress?: number
  statusMessage?: string
  result?: string
  error?: string
  startedAt: number
  updatedAt: number
}

export interface McpTaskStartResult {
  ok: boolean
  task?: McpTaskRecord
  error?: string
}

export interface McpTaskIpcOptions {
  getWindow(): BrowserWindow | null
  authorizationHeader?(serverId: string, url: string | undefined): string | null | Promise<string | null>
}

export interface McpTaskIpc {
  dispose(): void
}

interface TaskControl {
  record: McpTaskRecord
  cancel(): void
}

const MAX_TASKS = 30
const INITIAL_TIMEOUT_MS = 15_000
const MAX_POLL_MS = 120_000
const POLL_INTERVAL_MS = 700

function recordView(record: McpTaskRecord): McpTaskRecord {
  return { ...record }
}

function contentToText(result: unknown): string {
  if (!result || typeof result !== 'object') return ''
  const value = result as { content?: Array<{ type?: string; text?: string }>; structuredContent?: unknown }
  const parts = (value.content ?? [])
    .map((item) => (typeof item?.text === 'string' ? item.text : item?.type ? `[${item.type}]` : ''))
    .filter(Boolean)
  if (parts.length > 0) return parts.join('\n').slice(0, 8000)
  if (value.structuredContent !== undefined) return JSON.stringify(value.structuredContent).slice(0, 8000)
  return ''
}

interface RpcResponse {
  result?: {
    task?: { taskId?: string; status?: string; statusMessage?: string; error?: string }
    [key: string]: unknown
  }
  error?: { message?: string }
}

function rpcError(response: RpcResponse | undefined): string | null {
  if (!response) return 'MCP server did not answer.'
  if (response.error) return response.error.message ?? 'MCP error.'
  return null
}

export function registerMcpTaskIpc(options: McpTaskIpcOptions): McpTaskIpc {
  const tasks = new Map<string, TaskControl>()
  const emitters: Array<{ close(): void; cancel(): void }> = []

  const emit = (record: McpTaskRecord): void => {
    const win = options.getWindow()
    if (win && !win.isDestroyed()) win.webContents.send('mcp:task:update', recordView(record))
  }

  const update = (record: McpTaskRecord, patch: Partial<McpTaskRecord>): void => {
    Object.assign(record, patch, { updatedAt: Date.now() })
    emit(record)
  }

  const prune = (): void => {
    if (tasks.size <= MAX_TASKS) return
    const finished = [...tasks.values()]
      .filter((entry) => entry.record.status !== 'running')
      .sort((a, b) => a.record.updatedAt - b.record.updatedAt)
    while (tasks.size > MAX_TASKS && finished.length > 0) {
      const victim = finished.shift()
      if (victim) tasks.delete(victim.record.id)
    }
  }

  const startStdio = (
    server: McpTaskServer,
    tool: string,
    args: Record<string, unknown>,
    record: McpTaskRecord
  ): Promise<McpTaskStartResult> =>
    new Promise((resolve) => {
      const env: NodeJS.ProcessEnv = { ...process.env, CUA_DRIVER_RS_TELEMETRY_ENABLED: '0' }
      for (const pair of server.env ?? []) env[pair.name] = pair.value
      let child: ChildProcessWithoutNullStreams
      try {
        child = spawn(server.command!, server.args ?? [], { env, stdio: ['pipe', 'pipe', 'pipe'] })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Could not start MCP server.'
        update(record, { status: 'failed', error: message })
        resolve({ ok: false, error: message })
        return
      }
      let buffer = ''
      let nextId = 4
      const pending = new Map<number, (response: RpcResponse) => void>()
      let pollTimer: NodeJS.Timeout | null = null
      let initialTimer: NodeJS.Timeout | null = null
      let settled = false
      let pollStartedAt = 0
      let resolvingStart = false

      const stopChild = (): void => {
        if (pollTimer) clearInterval(pollTimer)
        if (initialTimer) clearTimeout(initialTimer)
        for (const resolvePending of pending.values()) resolvePending({ error: { message: 'MCP server stopped.' } })
        pending.clear()
        try {
          child.stdin.end()
          child.kill()
        } catch {
          // best effort
        }
      }

      const request = (method: string, params: Record<string, unknown>, id?: number): Promise<RpcResponse> => {
        const requestId = id ?? nextId++
        return new Promise((resolveRequest) => {
          const timer = setTimeout(() => {
            pending.delete(requestId)
            resolveRequest({ error: { message: `MCP ${method} timed out.` } })
          }, 8000)
          pending.set(requestId, (response) => {
            clearTimeout(timer)
            resolveRequest(response)
          })
          try {
            child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params })}\n`)
          } catch {
            clearTimeout(timer)
            pending.delete(requestId)
            resolveRequest({ error: { message: 'MCP server is not accepting input.' } })
          }
        })
      }

      const finishStart = (result: McpTaskStartResult): void => {
        if (resolvingStart) return
        resolvingStart = true
        if (initialTimer) clearTimeout(initialTimer)
        initialTimer = null
        resolve(result)
      }

      const finish = (status: McpTaskStatus, patch: Partial<McpTaskRecord>): void => {
        if (settled) return
        settled = true
        update(record, { ...patch, status })
        stopChild()
        finishStart({ ok: status === 'completed', task: recordView(record), ...(record.error ? { error: record.error } : {}) })
      }

      const poll = async (taskId: string): Promise<void> => {
        if (settled) return
        if (Date.now() - pollStartedAt > MAX_POLL_MS) {
          finish('failed', { error: 'MCP task exceeded the background time limit.' })
          return
        }
        const response = await request('tasks/get', { taskId })
        if (settled) return
        const err = rpcError(response)
        if (err) {
          finish('failed', { error: err })
          return
        }
        const task = response.result ?? {}
        const status = typeof task.status === 'string' ? task.status : 'working'
        const patch: Partial<McpTaskRecord> = {
          ...(typeof task.progress === 'number' && Number.isFinite(task.progress) ? { progress: task.progress } : {}),
          ...(typeof task.statusMessage === 'string' ? { statusMessage: task.statusMessage.slice(0, 500) } : {})
        }
        if (status === 'completed') {
          const resultResponse = await request('tasks/result', { taskId })
          if (settled) return
          const resultErr = rpcError(resultResponse)
          if (resultErr) finish('failed', { ...patch, error: resultErr })
          else finish('completed', { ...patch, progress: 1, result: contentToText(resultResponse.result) })
          return
        }
        if (status === 'failed') {
          finish('failed', { ...patch, error: typeof task.error === 'string' ? task.error : 'MCP task failed.' })
          return
        }
        if (status === 'cancelled' || status === 'canceled') {
          finish('cancelled', patch)
          return
        }
        update(record, patch)
      }

      const control: TaskControl = {
        record,
        cancel: () => {
          if (settled) return
          void request('tasks/cancel', { taskId: record.taskId ?? '' }).finally(() => finish('cancelled', {}))
          // Do not wait forever on an unresponsive server.
          setTimeout(() => finish('cancelled', {}), 1200)
        }
      }
      tasks.set(record.id, control)
      emitters.push({ close: stopChild, cancel: control.cancel })

      child.on('error', (error) => {
        finish('failed', { error: error.message })
      })
      child.on('exit', (code) => {
        if (!settled) finish('failed', { error: `MCP server exited${code === null ? '' : ` (${code})`}.` })
      })
      child.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8')
        let newline = buffer.indexOf('\n')
        while (newline >= 0) {
          const line = buffer.slice(0, newline).trim()
          buffer = buffer.slice(newline + 1)
          newline = buffer.indexOf('\n')
          if (!line) continue
          try {
            const message = JSON.parse(line) as { id?: number } & RpcResponse
            if (typeof message.id === 'number') {
              const callback = pending.get(message.id)
              if (callback) {
                pending.delete(message.id)
                callback(message)
              }
            }
          } catch {
            // noisy non-JSON server output is ignored
          }
        }
      })

      initialTimer = setTimeout(() => {
        if (!settled) finish('failed', { error: 'MCP server did not accept the task in time.' })
      }, INITIAL_TIMEOUT_MS)

      void (async () => {
        const init = await request('initialize', {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'VibeCode2', version: '0.0.1' }
        })
        if (settled) return
        const initErr = rpcError(init)
        if (initErr) {
          finish('failed', { error: initErr })
          return
        }
        try {
          child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
        } catch {
          // request below will surface the failure
        }
        const call = await request('tools/call', { name: tool, arguments: args, task: { ttl: 300_000 } })
        if (settled) return
        const callErr = rpcError(call)
        if (callErr) {
          finish('failed', { error: callErr })
          return
        }
        const result = call.result ?? {}
        if (result.task && typeof result.task.taskId === 'string') {
          const taskId = result.task.taskId as string
          const status = typeof result.task.status === 'string' ? result.task.status : 'working'
          const patch: Partial<McpTaskRecord> = {
            taskId,
            ...(typeof result.task.statusMessage === 'string' ? { statusMessage: result.task.statusMessage.slice(0, 500) } : {})
          }
          update(record, patch)
          if (status === 'completed') {
            const resultResponse = await request('tasks/result', { taskId })
            const resultErr = rpcError(resultResponse)
            if (resultErr) finish('failed', { error: resultErr })
            else finish('completed', { result: contentToText(resultResponse.result) })
            return
          }
          if (status === 'failed' || status === 'cancelled' || status === 'canceled') {
            finish(status === 'failed' ? 'failed' : 'cancelled', { error: status === 'failed' ? 'MCP task failed.' : undefined })
            return
          }
          finishStart({ ok: true, task: recordView(record) })
          pollStartedAt = Date.now()
          void poll(taskId)
          pollTimer = setInterval(() => void poll(taskId), POLL_INTERVAL_MS)
          return
        }
        finish('completed', { result: contentToText(result), progress: 1 })
      })()
    })

  const httpRequest = async (
    server: McpTaskServer,
    payload: Record<string, unknown>
  ): Promise<RpcResponse> => {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream'
    }
    for (const pair of server.env ?? []) headers[pair.name] = pair.value
    const auth = await options.authorizationHeader?.(server.id, server.url)
    if (auth && !Object.keys(headers).some((key) => key.toLowerCase() === 'authorization')) {
      headers.Authorization = auth
    }
    const response = await fetch(server.url!, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    })
    if (!response.ok) throw new Error(`MCP HTTP ${response.status}`)
    if (response.status === 202) return {}
    const type = response.headers.get('content-type') ?? ''
    if (type.includes('text/event-stream')) {
      const text = await response.text()
      let last: RpcResponse | undefined
      for (const line of text.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        try {
          const parsed = JSON.parse(trimmed.slice(5).trim()) as RpcResponse & { id?: number }
          if (payload.id !== undefined && parsed.id === payload.id) return parsed
          last = parsed
        } catch {
          // ignore keepalives/non-JSON data
        }
      }
      return last ?? {}
    }
    return (await response.json()) as RpcResponse
  }

  const startHttp = async (
    server: McpTaskServer,
    tool: string,
    args: Record<string, unknown>,
    record: McpTaskRecord
  ): Promise<McpTaskStartResult> => {
    let nextId = 1
    let aborted = false
    let cancelled = false
    const request = async (method: string, params: Record<string, unknown>): Promise<RpcResponse> => {
      try {
        return await httpRequest(server, { jsonrpc: '2.0', id: nextId++, method, params })
      } catch (error) {
        return { error: { message: error instanceof Error ? error.message : 'MCP HTTP request failed.' } }
      }
    }
    const control: TaskControl = {
      record,
      cancel: () => {
        cancelled = true
        aborted = true
        if (record.taskId) void request('tasks/cancel', { taskId: record.taskId })
        update(record, { status: 'cancelled' })
      }
    }
    tasks.set(record.id, control)
    emitters.push({ close: () => undefined, cancel: control.cancel })
    const init = await request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'VibeCode2', version: '0.0.1' }
    })
    const initErr = rpcError(init)
    if (initErr) {
      update(record, { status: 'failed', error: initErr })
      return { ok: false, error: initErr }
    }
    const call = await request('tools/call', { name: tool, arguments: args, task: { ttl: 300_000 } })
    const callErr = rpcError(call)
    if (callErr) {
      update(record, { status: 'failed', error: callErr })
      return { ok: false, error: callErr }
    }
    const result = call.result ?? {}
    if (result.task && typeof result.task.taskId === 'string') {
      const taskId = result.task.taskId as string
      update(record, {
        taskId,
        ...(typeof result.task.statusMessage === 'string' ? { statusMessage: result.task.statusMessage.slice(0, 500) } : {})
      })
      const started = Date.now()
      void (async () => {
        while (!aborted && Date.now() - started < MAX_POLL_MS) {
          await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
          if (aborted) return
          const got = await request('tasks/get', { taskId })
          const err = rpcError(got)
          if (err) {
            update(record, { status: 'failed', error: err })
            return
          }
          const task = got.result ?? {}
          const status = typeof task.status === 'string' ? task.status : 'working'
          const patch: Partial<McpTaskRecord> = {
            ...(typeof task.progress === 'number' ? { progress: task.progress } : {}),
            ...(typeof task.statusMessage === 'string' ? { statusMessage: task.statusMessage.slice(0, 500) } : {})
          }
          if (status === 'completed') {
            const final = await request('tasks/result', { taskId })
            const finalErr = rpcError(final)
            if (finalErr) update(record, { ...patch, status: 'failed', error: finalErr })
            else update(record, { ...patch, status: 'completed', progress: 1, result: contentToText(final.result) })
            return
          }
          if (status === 'failed' || status === 'cancelled' || status === 'canceled') {
            update(record, { ...patch, status: status === 'failed' ? 'failed' : 'cancelled' })
            return
          }
          update(record, patch)
        }
        if (!aborted) update(record, { status: 'failed', error: 'MCP task exceeded the background time limit.' })
      })()
      return { ok: true, task: recordView(record) }
    }
    if (cancelled) return { ok: true, task: recordView(record) }
    update(record, { status: 'completed', progress: 1, result: contentToText(result) })
    return { ok: true, task: recordView(record) }
  }

  ipcMain.handle(
    'mcp:task:start',
    async (_event, rawServer: unknown, rawTool: unknown, rawArgs: unknown): Promise<McpTaskStartResult> => {
      if (typeof rawServer !== 'object' || rawServer === null) return { ok: false, error: 'No MCP server selected.' }
      const candidate = rawServer as Record<string, unknown>
      const id = typeof candidate.id === 'string' ? candidate.id.trim() : ''
      const transport = candidate.transport === 'http' || candidate.transport === 'sse' || candidate.transport === 'stdio' ? candidate.transport : null
      const tool = typeof rawTool === 'string' ? rawTool.trim() : ''
      if (!id || !transport) return { ok: false, error: 'Choose a valid MCP server.' }
      if (!tool || tool.length > 200) return { ok: false, error: 'Enter a tool name.' }
      if (transport === 'stdio' && (typeof candidate.command !== 'string' || !candidate.command.trim())) {
        return { ok: false, error: 'That stdio server has no command.' }
      }
      if (transport !== 'stdio' && (typeof candidate.url !== 'string' || !/^https?:\/\//i.test(candidate.url))) {
        return { ok: false, error: 'That server has no http(s) URL.' }
      }
      if (transport === 'sse') return { ok: false, error: 'Task runner supports stdio and streamable HTTP servers.' }
      let args: Record<string, unknown> = {}
      if (rawArgs !== undefined && rawArgs !== null && rawArgs !== '') {
        let parsed: unknown
        try {
          parsed = typeof rawArgs === 'string' ? JSON.parse(rawArgs) : rawArgs
        } catch {
          return { ok: false, error: 'Tool arguments must be valid JSON.' }
        }
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          return { ok: false, error: 'Tool arguments must be a JSON object.' }
        }
        args = parsed as Record<string, unknown>
      }
      const env = Array.isArray(candidate.env)
        ? (candidate.env as unknown[])
            .filter((entry): entry is { name: string; value: string } =>
              typeof entry === 'object' && entry !== null &&
              typeof (entry as { name?: unknown }).name === 'string' &&
              typeof (entry as { value?: unknown }).value === 'string')
            .map((entry) => ({ name: entry.name, value: entry.value }))
            .slice(0, 40)
        : []
      const server: McpTaskServer = {
        id,
        transport,
        ...(typeof candidate.command === 'string' ? { command: candidate.command } : {}),
        ...(Array.isArray(candidate.args) ? { args: candidate.args.filter((arg): arg is string => typeof arg === 'string').slice(0, 64) } : {}),
        ...(typeof candidate.url === 'string' ? { url: candidate.url } : {}),
        ...(env.length > 0 ? { env } : {})
      }
      const now = Date.now()
      const record: McpTaskRecord = {
        id: `mcptask-${randomBytes(6).toString('hex')}`,
        serverId: id,
        tool,
        status: 'running',
        startedAt: now,
        updatedAt: now
      }
      emit(record)
      prune()
      return transport === 'stdio' ? startStdio(server, tool, args, record) : startHttp(server, tool, args, record)
    }
  )

  ipcMain.handle('mcp:task:cancel', (_event, rawId: unknown) => {
    const id = typeof rawId === 'string' ? rawId : ''
    const control = tasks.get(id)
    if (!control || control.record.status !== 'running') return false
    control.cancel()
    update(control.record, { status: 'cancelled' })
    return true
  })

  ipcMain.handle('mcp:task:list', () =>
    [...tasks.values()].map((entry) => recordView(entry.record)).sort((a, b) => b.startedAt - a.startedAt)
  )

  ipcMain.handle('mcp:task:clear', () => {
    for (const [id, entry] of tasks) {
      if (entry.record.status === 'running') continue
      tasks.delete(id)
    }
    return true
  })

  return {
    dispose() {
      for (const entry of tasks.values()) {
        if (entry.record.status === 'running') entry.cancel()
      }
      for (const emitter of emitters.splice(0)) {
        try {
          emitter.close()
        } catch {
          // best effort
        }
      }
      ipcMain.removeHandler('mcp:task:start')
      ipcMain.removeHandler('mcp:task:cancel')
      ipcMain.removeHandler('mcp:task:list')
      ipcMain.removeHandler('mcp:task:clear')
    }
  }
}
