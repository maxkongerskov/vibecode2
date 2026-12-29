import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listProjectAgents, listProjectCommands, listProjectPlugins } from '@modules/projects'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('declarative plugin bundles', () => {
  it('lists bundles and surfaces their commands and agents', async () => {
    const root = mkdtempSync(join(tmpdir(), 'vibecode2-plugin-'))
    dirs.push(root)
    const bundle = join(root, '.vibecoder/plugins/review-kit')
    mkdirSync(join(bundle, 'commands'), { recursive: true })
    mkdirSync(join(bundle, 'agents'), { recursive: true })
    writeFileSync(join(bundle, 'plugin.json'), JSON.stringify({ id: 'review-kit', name: 'Review Kit', description: 'Review helpers' }))
    writeFileSync(join(bundle, 'commands/audit.md'), '---\ndescription: Audit\n---\nAudit $ARGUMENTS')
    writeFileSync(join(bundle, 'agents/auditor.md'), '---\nname: auditor\ndescription: Auditor\n---\nAudit code')
    const plugins = await listProjectPlugins(root)
    expect(plugins).toEqual([
      { id: 'review-kit', name: 'Review Kit', description: 'Review helpers', path: bundle, commands: 1, agents: 1, skills: 0, hooks: 0, mcp: 0 }
    ])
    expect((await listProjectCommands(root)).map((command) => command.name)).toEqual(['audit'])
    expect((await listProjectAgents(root)).map((agent) => agent.name)).toEqual(['auditor'])
  })
})
