import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { probeMcpServer } from '@modules/projects'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('MCP stdio health probe', () => {
  it('initializes and lists tools from a stdio MCP server', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vibecode2-mcp-'))
    dirs.push(dir)
    const script = join(dir, 'server.mjs')
    writeFileSync(
      script,
      `import readline from 'node:readline';\nconst rl = readline.createInterface({ input: process.stdin });\nrl.on('line', (line) => {\n  const msg = JSON.parse(line);\n  if (msg.method === 'initialize') console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } }));\n  if (msg.method === 'tools/list') console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'alpha' }, { name: 'beta' }] } }));\n});\n`
    )
    const result = await probeMcpServer({ id: 'fake', transport: 'stdio', command: process.execPath, args: [script] })
    expect(result).toMatchObject({ ok: true, serverId: 'fake', tools: ['alpha', 'beta'] })
  })
})
