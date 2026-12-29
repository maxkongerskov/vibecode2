import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { sidecarBinary } from './helpers/sidecar-harness'

const fakeServer = `import readline from 'node:readline'
const rl = readline.createInterface({ input: process.stdin })
let calls = 0
rl.on('line', (line) => {
  const message = JSON.parse(line)
  if (message.method === 'initialize') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake-demo', version: '1' } } }))
  } else if (message.method === 'tools/list') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [
      { name: 'echo', inputSchema: { type: 'object' } },
      { name: 'huge', inputSchema: { type: 'object' } },
      { name: 'fail', inputSchema: { type: 'object' } }
    ] } }))
  } else if (message.method === 'tools/call') {
    calls += 1
    const name = message.params.name
    if (name === 'fail') {
      console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { isError: true, content: [{ type: 'text', text: 'element_disabled Bearer supersecret123456 sk-live-secret123456' }] } }))
    } else if (name === 'huge') {
      const text = 'HEAD_MARK' + '🙂'.repeat(40000) + 'TAIL_MARK'
      console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text }] } }))
    } else {
      const env = process.env.FAKE_TOKEN ?? ''
      const args = process.argv.slice(2).join(',')
      const text = 'ECHO ' + name + ' env=' + env + ' args=' + args + ' calls=' + calls + ' meta=' + JSON.stringify(message.params._meta ?? {})
      console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text }] } }))
    }
  }
})
`

interface ProxyResponse {
  id?: number
  result?: { isError?: boolean; content?: { type?: string; text?: string }[] }
}

function parseMessages(stdout: string): ProxyResponse[] {
  return stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ProxyResponse)
}

function startProxy(
  mode: '--mcp-proxy' | '--cua-proxy',
  serverArgs: string[],
  env: Record<string, string>
) {
  const child = spawn(sidecarBinary(), [mode, '--', process.execPath, ...serverArgs], {
    env: { ...process.env, ...env }
  })
  child.stdout.setEncoding('utf8')
  const responses = new Map<number, ProxyResponse>()
  let buffer = ''
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk
    let index = buffer.indexOf('\n')
    while (index !== -1) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      if (line) {
        const parsed = JSON.parse(line) as ProxyResponse
        if (typeof parsed.id === 'number') responses.set(parsed.id, parsed)
      }
      index = buffer.indexOf('\n')
    }
  })
  const waitFor = async (id: number): Promise<void> => {
    const started = Date.now()
    while (!responses.has(id) && Date.now() - started < 5000) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(responses.has(id), `response ${id} timed out`).toBe(true)
  }
  const finish = async (): Promise<void> => {
    child.stdin.end()
    await new Promise<void>((resolve) => child.on('exit', () => resolve()))
  }
  return { child, responses, waitFor, finish }
}

describe('generic stdio MCP proxy safety', () => {
  it('allows calls, keeps env and args intact, and bounds huge UTF-8 output', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vc2-mcp-proxy-'))
    try {
      const server = join(dir, 'fake-mcp.mjs')
      const audit = join(dir, 'audit.jsonl')
      writeFileSync(server, fakeServer)
      const result = spawnSync(
        sidecarBinary(),
        ['--mcp-proxy', '--', process.execPath, server, '--flag', 'value'],
        {
          input: [
            '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}',
            '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"echo","arguments":{"x":1}}}',
            '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"huge","arguments":{}}}'
          ].join('\n') + '\n',
          encoding: 'utf8',
          env: {
            ...process.env,
            FAKE_TOKEN: 'server-secret',
            VIBECODE2_MCP_MAX_OUTPUT_BYTES: '512',
            VIBECODE2_MCP_AUDIT: audit
          },
          timeout: 15_000
        }
      )
      expect(result.status, result.stderr).toBe(0)
      const byId = new Map(parseMessages(result.stdout).map((message) => [message.id, message]))
      expect(byId.get(1)?.result?.content).toBeUndefined()
      const echo = byId.get(2)?.result?.content?.[0]?.text ?? ''
      expect(echo).toContain('ECHO echo')
      expect(echo).toContain('env=server-secret')
      expect(echo).toContain('args=--flag,value')
      expect(echo).toContain('calls=1')
      // No CUA metadata is injected into a non-CUA server's tool call.
      expect(echo).toContain('meta={}')
      expect(byId.get(2)?.result?.isError).toBeUndefined()

      const huge = byId.get(3)?.result?.content?.[0]?.text ?? ''
      expect(huge).toContain('HEAD_MARK')
      expect(huge).toContain('TAIL_MARK')
      expect(huge).toContain('bytes omitted; showing head')
      expect(Buffer.byteLength(huge, 'utf8')).toBeLessThanOrEqual(512)
      expect(huge).not.toContain('🙂'.repeat(100))

      const entries = readFileSync(audit, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { tool: string; decision: string; reason: string })
      expect(entries.some((entry) => entry.tool === 'echo' && entry.decision === 'allow')).toBe(true)
      expect(entries.some((entry) => entry.tool === 'huge' && entry.decision === 'allow')).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses an immediate identical failed MCP retry and redacts secrets in the refusal and audit', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vc2-mcp-proxy-'))
    try {
      const server = join(dir, 'fake-mcp.mjs')
      const audit = join(dir, 'audit.jsonl')
      writeFileSync(server, fakeServer)
      const proxy = startProxy('--mcp-proxy', [server, '--api-key', 'sk-argsecret123456'], {
        FAKE_TOKEN: 'server-secret',
        VIBECODE2_MCP_AUDIT: audit
      })
      try {
        proxy.child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"fail","arguments":{"view":1}}}\n')
        await proxy.waitFor(1)
        proxy.child.stdin.write('{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"fail","arguments":{"view":1}}}\n')
        await proxy.waitFor(2)
        proxy.child.stdin.write('{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"echo","arguments":{"ok":true}}}\n')
        await proxy.waitFor(3)
      } finally {
        await proxy.finish()
      }
      expect(proxy.responses.get(1)?.result?.isError).toBe(true)
      expect(proxy.responses.get(1)?.result?.content?.[0]?.text).toContain('element_disabled')
      const refused = proxy.responses.get(2)?.result?.content?.[0]?.text ?? ''
      expect(refused).toContain('Refusing to repeat the identical MCP `fail` call')
      expect(refused).toContain('Bearer [REDACTED:bearer]')
      expect(refused).toContain('[REDACTED:api-key]')
      expect(refused).not.toContain('supersecret123456')
      expect(refused).not.toContain('sk-live-secret123456')
      // The changed call clears the lock and reaches the server; the refused call never did.
      expect(proxy.responses.get(3)?.result?.content?.[0]?.text).toContain('calls=2')

      const auditText = readFileSync(audit, 'utf8')
      expect(auditText).toContain('Refusing to repeat the identical MCP `fail` call')
      expect(auditText).toContain('[REDACTED')
      expect(auditText).not.toContain('supersecret123456')
      expect(auditText).not.toContain('sk-live-secret123456')
      expect(auditText).not.toContain('sk-argsecret123456')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('redacts secrets in CUA proxy refusal and audit while keeping cua_driver policy metadata', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vc2-cua-proxy-'))
    try {
      const server = join(dir, 'fake-mcp.mjs')
      const audit = join(dir, 'cua-audit.jsonl')
      writeFileSync(server, fakeServer)
      const proxy = startProxy('--cua-proxy', [server, '--api-key', 'sk-argsecret123456'], {
        VIBECODE2_CUA_POLICY: JSON.stringify({ defaultAppAccess: 'allow', apps: [] }),
        VIBECODE2_CUA_AUDIT: audit
      })
      try {
        proxy.child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"echo","arguments":{"launch":"Calculator"}}}\n')
        await proxy.waitFor(1)
        proxy.child.stdin.write('{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"fail","arguments":{"view":1}}}\n')
        await proxy.waitFor(2)
        proxy.child.stdin.write('{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"fail","arguments":{"view":1}}}\n')
        await proxy.waitFor(3)
      } finally {
        await proxy.finish()
      }
      const allowed = proxy.responses.get(1)?.result?.content?.[0]?.text ?? ''
      expect(allowed).toContain('"vibecode2/computerUse"')
      expect(allowed).toContain('"confirmation_policies":{"computer_use":"allow"}')
      const refused = proxy.responses.get(3)?.result?.content?.[0]?.text ?? ''
      expect(refused).toContain('Refusing to repeat the identical cua_driver `fail` call')
      expect(refused).toContain('Bearer [REDACTED:bearer]')

      const auditText = readFileSync(audit, 'utf8')
      expect(auditText).toContain('"decision":"allow","reason":"","timestamp"')
      expect(auditText).toContain('"tool":"echo"')
      expect(auditText).toContain('Refusing to repeat the identical cua_driver `fail` call')
      expect(auditText).not.toContain('supersecret123456')
      expect(auditText).not.toContain('sk-live-secret123456')
      expect(auditText).not.toContain('sk-argsecret123456')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
