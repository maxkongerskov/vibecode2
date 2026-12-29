import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { probeMcpServer } from '@modules/projects'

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
