import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createProjectSkill } from '@modules/projects'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('project skill creation', () => {
  it('writes a valid SKILL.md and refuses duplicates or invalid names', async () => {
    const root = mkdtempSync(join(tmpdir(), 'vibecode2-skill-'))
    dirs.push(root)
    const created = await createProjectSkill(root, 'code-review', 'Review changes carefully')
    expect(created).toMatchObject({ ok: true, name: 'code-review' })
    const text = readFileSync(join(root, '.vibecoder/skills/code-review/SKILL.md'), 'utf8')
    expect(text).toContain('name: code-review')
    expect(text).toContain('description: Review changes carefully')
    expect((await createProjectSkill(root, 'code-review')).ok).toBe(false)
    expect((await createProjectSkill(root, 'Bad Name')).ok).toBe(false)
  })
})
