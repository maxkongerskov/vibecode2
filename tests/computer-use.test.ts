import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { probeMcpServer } from '@modules/projects'
import { sidecarBinary } from './helpers/sidecar-harness'

const cua = join(homedir(), '.local/bin/cua-driver')

describe('cua-driver computer use integration', () => {
  it.skipIf(!existsSync(cua))('exposes desktop tools through the stdio MCP probe', async () => {
    const result = await probeMcpServer(
      {
        id: 'cua_driver',
        transport: 'stdio',
        command: cua,
        args: ['mcp'],
        env: [{ name: 'CUA_DRIVER_RS_TELEMETRY_ENABLED', value: '0' }]
      },
      12_000
    )
    expect(result.ok, result.error).toBe(true)
    expect(result.tools.length).toBeGreaterThan(0)
    expect(
      result.tools.includes('computer') || result.tools.includes('get_window_state')
    ).toBe(true)
  }, 20_000)
})


describe('VibeCode2 computer-use policy proxy', () => {
  const fakeServer = `import readline from 'node:readline'
const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const message = JSON.parse(line)
  if (message.method === 'initialize') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake-cua', version: '1' } } }))
  } else if (message.method === 'tools/list') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'apps', inputSchema: { type: 'object' } }, { name: 'computer', inputSchema: { type: 'object' } }] } }))
  } else if (message.method === 'tools/call') {
    if (message.params.arguments && message.params.arguments.fail === true) {
      console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { isError: true, content: [{ type: 'text', text: 'element_disabled' }] } }))
    } else {
      console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'OK ' + message.params.name + ' ' + JSON.stringify(message.params._meta ?? {}) }] } }))
    }
  }
})
`

  function runFake(lines: string[], policy: unknown, dir: string) {
    const server = join(dir, 'fake-cua-mcp.mjs')
    const audit = join(dir, 'audit.jsonl')
    writeFileSync(server, fakeServer)
    const result = spawnSync(
      sidecarBinary(),
      ['--cua-proxy', '--', process.execPath, server],
      {
        input: `${lines.join('\n')}\n`,
        encoding: 'utf8',
        env: {
          ...process.env,
          VIBECODE2_CUA_POLICY: JSON.stringify(policy),
          VIBECODE2_CUA_AUDIT: audit
        },
        timeout: 15_000
      }
    )
    expect(result.status, result.stderr).toBe(0)
    const messages = result.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { id?: number; result?: { content?: { text?: string }[]; isError?: boolean } })
    return { result, messages, audit }
  }

  it('allows listed apps, denies unlisted apps, and audits both', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vc2-cua-proxy-'))
    try {
      const { messages, audit } = runFake(
        [
          '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}',
          '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"apps","arguments":{"launch":"Calculator"}}}',
          '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"apps","arguments":{"launch":"Notes"}}}',
          '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"computer","arguments":{"view":1,"actions":[{"key":"enter"}]}}}'
        ],
        { defaultAppAccess: 'deny', apps: [{ app: 'Calculator', access: 'allow' }] },
        dir
      )
      const byId = new Map(messages.map((message) => [message.id, message]))
      expect(byId.get(1)?.result?.content).toBeUndefined()
      expect(byId.get(2)?.result?.content?.[0]?.text).toContain('OK apps')
      const allowedMeta = JSON.parse(byId.get(2)?.result?.content?.[0]?.text?.slice('OK apps '.length) ?? '{}')
      expect(allowedMeta['vibecode2/computerUse']).toMatchObject({ app: 'Calculator', decision: 'allow' })
      expect(allowedMeta.confirmation_policies).toEqual({ computer_use: 'allow' })
      expect(byId.get(3)?.result?.isError).toBe(true)
      expect(byId.get(3)?.result?.content?.[0]?.text).toContain('Notes is not on the allow-list')
      // Selection stayed on Calculator, so the subsequent computer action is allowed.
      expect(byId.get(4)?.result?.content?.[0]?.text).toContain('OK computer')
      const entries = readFileSync(audit, 'utf8').trim().split('\n').map((line) => JSON.parse(line)).filter((entry) => entry.tool !== '_proxy')
      expect(entries.map((entry) => [entry.tool, entry.app, entry.decision])).toEqual([
        ['apps', 'Calculator', 'allow'],
        ['apps', 'Notes', 'deny'],
        ['computer', 'Calculator', 'allow']
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses an immediate identical retry after a failed CUA call', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vc2-cua-proxy-'))
    try {
      writeFileSync(join(dir, 'fake-cua-mcp.mjs'), fakeServer)
      const server = join(dir, 'fake-cua-mcp.mjs')
      const audit = join(dir, 'audit.jsonl')
      const child = spawn(sidecarBinary(), ['--cua-proxy', '--', process.execPath, server], {
        env: { ...process.env, VIBECODE2_CUA_POLICY: JSON.stringify({ defaultAppAccess: 'allow', apps: [] }), VIBECODE2_CUA_AUDIT: audit }
      })
      child.stdout.setEncoding('utf8')
      const responses = new Map<number, { id?: number; result?: { content?: { text?: string }[]; isError?: boolean } }>()
      let buffer = ''
      child.stdout.on('data', (chunk: string) => {
        buffer += chunk
        let index = buffer.indexOf('\n')
        while (index !== -1) {
          const line = buffer.slice(0, index).trim()
          buffer = buffer.slice(index + 1)
          if (line) {
            const parsed = JSON.parse(line) as { id?: number }
            if (typeof parsed.id === 'number') responses.set(parsed.id, parsed)
          }
          index = buffer.indexOf('\n')
        }
      })
      const waitFor = async (id: number): Promise<void> => {
        const started = Date.now()
        while (!responses.has(id) && Date.now() - started < 4000) {
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        expect(responses.has(id), `response ${id} timed out`).toBe(true)
      }
      const calls = [
        '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"computer","arguments":{"view":1,"fail":true}}}',
        '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"computer","arguments":{"view":1,"fail":true}}}',
        '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"computer","arguments":{"view":2,"actions":[{"key":"enter"}]}}}'
      ]
      for (const [index, call] of calls.entries()) {
        child.stdin.write(`${call}\n`)
        await waitFor(index + 1)
      }
      child.stdin.end()
      await new Promise<void>((resolve) => child.on('exit', () => resolve()))
      expect(responses.get(1)?.result?.isError).toBe(true)
      expect(responses.get(1)?.result?.content?.[0]?.text).toBe('element_disabled')
      expect(responses.get(2)?.result?.isError).toBe(true)
      expect(responses.get(2)?.result?.content?.[0]?.text).toContain('Refusing to repeat the identical cua_driver `computer` call')
      // A changed call clears the lock and reaches the driver.
      expect(responses.get(3)?.result?.content?.[0]?.text).toContain('OK computer')
      expect(readFileSync(audit, 'utf8')).toContain('Refusing to repeat')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('redacts credentials from CUA audit reasons and proxy args', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vc2-cua-proxy-'))
    try {
      const bearer = 'qwertyuiopasdfghjklzxcvbnm123456'
      const skKey = 'sk-proj-abcdefghijklmnopqrstuvwx1234'
      const { audit } = runFake(
        [
          `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"apps","arguments":{"launch":"Bearer ${bearer}"}}}`,
          `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"apps","arguments":{"launch":"${skKey}"}}}`
        ],
        { defaultAppAccess: 'deny', apps: [] },
        dir
      )
      const raw = readFileSync(audit, 'utf8')
      expect(raw).not.toContain(bearer)
      expect(raw).not.toContain(skKey)
      expect(raw).toContain('[REDACTED:bearer]')
      expect(raw).toContain('[REDACTED:api-key]')
      // Every line is still valid JSON after redaction.
      for (const line of raw.trim().split('\n')) {
        expect(() => JSON.parse(line)).not.toThrow()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('honours an explicit deny rule under allow-by-default and fails closed with no allowed app', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vc2-cua-proxy-'))
    try {
      const denied = runFake(
        [
          '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"apps","arguments":{"launch":"Calculator"}}}',
          '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"apps","arguments":{}}}'
        ],
        { defaultAppAccess: 'allow', apps: [{ app: 'com.apple.calculator', access: 'deny' }] },
        dir
      )
      const deniedById = new Map(denied.messages.map((message) => [message.id, message]))
      expect(deniedById.get(1)?.result?.isError).toBe(true)
      expect(deniedById.get(1)?.result?.content?.[0]?.text).toContain('denied by the app rule')
      expect(deniedById.get(2)?.result?.content?.[0]?.text).toContain('OK apps')

      const noSelection = runFake(
        ['{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"computer","arguments":{"view":1}}}'],
        { defaultAppAccess: 'deny', apps: [] },
        dir
      )
      expect(noSelection.messages[0]?.result?.isError).toBe(true)
      expect(noSelection.messages[0]?.result?.content?.[0]?.text).toContain('no allowed app is selected')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
