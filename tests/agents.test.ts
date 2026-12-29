import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defaultAgentTemplate, listProjectAgents, writeProjectAgent } from '@modules/projects'

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vibecode2-agents-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('custom agents', () => {
  it('discovers .claude and .vibecoder agents and lets project definitions win', async () => {
    const root = tempDir()
    mkdirSync(join(root, '.claude/agents'), { recursive: true })
    mkdirSync(join(root, '.vibecoder/agents'), { recursive: true })
    const write = (rel: string, body: string) => writeFileSync(join(root, rel), body)
    write('.claude/agents/reviewer.md', '---\nname: reviewer\ndescription: Claude reviewer\n---\nbody')
    write('.vibecoder/agents/reviewer.md', '---\nname: reviewer\ndescription: Project reviewer\ntools: read_file\n---\nproject body')
    write('.vibecoder/agents/bad name.md', 'ignored')
    const agents = await listProjectAgents(root)
    expect(agents.map((agent) => `${agent.name}:${agent.source}:${agent.description}`)).toEqual([
      'reviewer:project:Project reviewer'
    ])
  })

  it('writes a project agent template and rejects bad names or oversized files', async () => {
    const root = tempDir()
    const saved = await writeProjectAgent(root, 'reviewer', defaultAgentTemplate('reviewer'))
    expect(saved.ok).toBe(true)
    expect(saved.agent?.name).toBe('reviewer')
    expect(readFileSync(join(root, '.vibecoder/agents/reviewer.md'), 'utf8')).toContain('name: reviewer')
    expect((await writeProjectAgent(root, '../evil', 'x')).ok).toBe(false)
    expect((await writeProjectAgent(root, 'huge', 'x'.repeat(70 * 1024))).ok).toBe(false)
  })
})
