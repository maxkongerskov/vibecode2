// Project instruction and memory document editor backend.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  PROJECT_DOC_KINDS,
  PROJECT_DOC_PATHS,
  isProjectDocKind,
  readProjectDoc,
  writeProjectDoc
} from '@modules/projects'

const tempDirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vibecode2-docs-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('project documents', () => {
  it('covers the five known instruction and memory files', () => {
    expect(PROJECT_DOC_KINDS).toEqual(['instructions', 'agents', 'claude', 'memory', 'decisions'])
    expect(PROJECT_DOC_PATHS.instructions).toBe('.agentos/instructions.md')
    expect(PROJECT_DOC_PATHS.memory).toBe('MEMORY.md')
    expect(isProjectDocKind('agents')).toBe(true)
    expect(isProjectDocKind('../evil')).toBe(false)
  })

  it('reads a missing document as an empty, existing-false file', async () => {
    const root = tempDir()
    const doc = await readProjectDoc(root, 'instructions')
    expect(doc).toMatchObject({ ok: true, kind: 'instructions', exists: false, content: '' })
    expect(doc.path).toBe(join(root, '.agentos/instructions.md'))
  })

  it('writes and reads back instructions, memory and decisions inside the project', async () => {
    const root = tempDir()
    const saved = await writeProjectDoc(root, 'instructions', '# Project\nRun npm test.\n')
    expect(saved).toMatchObject({ ok: true, exists: true, content: '# Project\nRun npm test.\n' })
    expect(readFileSync(join(root, '.agentos/instructions.md'), 'utf8')).toContain('npm test')
    expect(await readProjectDoc(root, 'instructions')).toMatchObject({
      ok: true,
      exists: true,
      content: '# Project\nRun npm test.\n'
    })

    await writeProjectDoc(root, 'memory', 'Remember the staging port.\n')
    expect(readFileSync(join(root, 'MEMORY.md'), 'utf8')).toContain('staging port')
    await writeProjectDoc(root, 'decisions', 'Use Swift sidecar.\n')
    expect(readFileSync(join(root, 'DECISIONS.md'), 'utf8')).toContain('Swift sidecar')
  })

  it('refuses a document over the 64 KB editor limit', async () => {
    const root = tempDir()
    const tooLarge = 'x'.repeat(70 * 1024)
    expect(await writeProjectDoc(root, 'agents', tooLarge)).toMatchObject({ ok: false })
    const saved = await writeProjectDoc(root, 'agents', '# AGENTS\n')
    expect(saved.ok).toBe(true)
  })
})
