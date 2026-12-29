// Lightweight MCP stdio health probe for Settings → MCP: spawn the configured server,
// initialize, list tools, then stop. Bounded in time/output; no state is persisted.
import { spawn } from 'node:child_process'

export interface McpProbeServer {
  id: string
  transport: 'stdio' | 'http' | 'sse'
  command?: string
  args?: string[]
  url?: string
  env?: { name: string; value: string }[]
}

export interface McpProbeResult {
  ok: boolean
  serverId: string
  tools: string[]
  taskTools?: string[]
  error?: string
  durationMs: number
}

export function probeMcpServer(server: McpProbeServer, timeoutMs = 6000): Promise<McpProbeResult> {
  const started = Date.now()
  if (server.transport !== 'stdio' || !server.command) {
    return Promise.resolve({
      ok: false,
      serverId: server.id,
      tools: [],
      error: server.transport === 'stdio' ? 'No command configured.' : 'Health probe is available for stdio servers here; HTTP/SSE auth is handled by the engine.',
      durationMs: 0
    })
  }
  return new Promise((resolvePromise) => {
    const env: NodeJS.ProcessEnv = { ...process.env, CUA_DRIVER_RS_TELEMETRY_ENABLED: '0' }
    for (const pair of server.env ?? []) env[pair.name] = pair.value
    let child
    try {
      child = spawn(server.command!, server.args ?? [], { env, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (error) {
      resolvePromise({ ok: false, serverId: server.id, tools: [], error: error instanceof Error ? error.message : 'Could not start MCP server.', durationMs: Date.now() - started })
      return
    }
    let buffer = ''
    let stderr = ''
    let settled = false
    let tools: string[] = []
    let taskTools: string[] = []
    const finish = (ok: boolean, error?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        child?.stdin.end()
        child?.kill()
      } catch {
        // best effort
      }
      resolvePromise({ ok, serverId: server.id, tools, ...(taskTools.length > 0 ? { taskTools } : {}), ...(error ? { error } : {}), durationMs: Date.now() - started })
    }
    const timer = setTimeout(() => finish(false, tools.length > 0 ? undefined : 'MCP server did not answer in time.'), timeoutMs)
    const send = (payload: unknown): void => {
      try {
        child.stdin.write(`${JSON.stringify(payload)}\n`)
      } catch {
        // handled by exit/timeout
      }
    }
    child.on('error', (error) => finish(false, error.message))
    child.on('exit', (code) => {
      if (!settled && tools.length === 0) finish(false, `MCP server exited${code === null ? '' : ` (${code})`}`)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString('utf8')}`.slice(-2000)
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
          const message = JSON.parse(line) as { id?: number; result?: { tools?: Array<{ name?: string; execution?: { taskSupport?: string } }> }; error?: { message?: string } }
          if (message.id === 1 && message.error) {
            finish(false, message.error.message ?? 'MCP initialize failed.')
            return
          }
          if (message.id === 2) {
            if (message.error) {
              finish(false, message.error.message ?? 'MCP tools/list failed.')
              return
            }
            tools = (message.result?.tools ?? []).map((tool) => tool.name ?? '').filter(Boolean)
            taskTools = (message.result?.tools ?? [])
              .filter((tool) => typeof tool.execution?.taskSupport === 'string' && tool.execution.taskSupport !== 'forbidden')
              .map((tool) => tool.name ?? '')
              .filter(Boolean)
            finish(true)
            return
          }
        } catch {
          // non-JSON warning lines from noisy servers are ignored
        }
      }
    })
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'VibeCode2', version: '0.0.1' }
      }
    })
    send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  })
}
