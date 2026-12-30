// @context mentions: pure composer helpers, bounded workspace expansion, and the picker.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  Composer,
  applyMention,
  expandContextRefs,
  extractContextRefs,
  matchingFiles,
  mentionQuery
} from '@modules/composer'
import { expandContextRef, expandDroppedFolder, listProjectFiles, saveImageAttachment } from '@modules/projects'
import { DEFAULT_MODES } from '@modules/modes'

const tempDirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vibecode2-context-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('mention parser and menu helpers', () => {
  it('detects a trailing @query and ignores email addresses', () => {
    expect(mentionQuery('look at @src/ap')).toEqual({ start: 8, query: 'src/ap' })
    expect(mentionQuery('@')).toEqual({ start: 0, query: '' })
    expect(mentionQuery('mail me at dude@example.com')).toBeNull()
    expect(mentionQuery('@foo bar')).toBeNull()
  })

  it('matches files by prefix then substring', () => {
    const files = ['src/app.ts', 'src/components/Button.tsx', 'docs/app.md', 'README.md']
    expect(matchingFiles(files, 'app')).toEqual(['src/app.ts', 'docs/app.md'])
    expect(matchingFiles(files, 'but')).toEqual(['src/components/Button.tsx'])
    expect(matchingFiles(files, '', 2)).toEqual(['src/app.ts', 'src/components/Button.tsx'])
  })

  it('replaces the typed mention with the selected path and trailing space', () => {
    const mention = mentionQuery('check @src/ap')!
    expect(applyMention('check @src/ap', mention, 'src/app.ts')).toBe('check @src/app.ts ')
  })

  it('extracts explicit refs and trims trailing punctuation', () => {
    expect(extractContextRefs('Review @file:src/a.ts:1-4, and @diff; see @folder:src and @src/app.ts.')).toEqual([
      { ref: 'file:src/a.ts:1-4', raw: '@file:src/a.ts:1-4', index: 7 },
      { ref: 'diff', raw: '@diff', index: 31 },
      { ref: 'folder:src', raw: '@folder:src', index: 42 },
      { ref: 'src/app.ts', raw: '@src/app.ts', index: 58 }
    ])
    expect(extractContextRefs('email dude@example.com')).toEqual([])
  })

  it('appends only successful context expansions', async () => {
    const result = await expandContextRefs('check @src/a.ts and @missing', async (ref) =>
      ref === 'src/a.ts'
        ? { ok: true, label: '@src/a.ts', content: 'const a = 1' }
        : { ok: false, label: '@missing', error: 'nope' }
    )
    expect(result.attached).toBe(1)
    expect(result.text).toBe('check @src/a.ts and @missing\n\n--- Attached Context ---\n@src/a.ts:\nconst a = 1')
  })
})

describe('workspace file index and context expansion', () => {
  it('lists project files and expands file ranges, folders and binary refusal', async () => {
    const root = tempDir()
    mkdirSync(join(root, 'src'), { recursive: true })
    writeFileSync(join(root, 'src/a.ts'), 'line1\nline2\nline3\nline4\n')
    writeFileSync(join(root, 'src/b.ts'), 'export const b = 2\n')
    writeFileSync(join(root, 'binary.dat'), Buffer.from([0, 1, 2, 3]))

    const files = await listProjectFiles(root)
    expect(files).toEqual(['binary.dat', 'src/a.ts', 'src/b.ts'])

    expect(await expandContextRef(root, 'file:src/a.ts:2-3')).toEqual({
      ok: true,
      label: '@src/a.ts:2-3',
      content: 'line2\nline3'
    })
    expect(await expandContextRef(root, 'src/a.ts')).toEqual({ ok: true, label: '@src/a.ts', content: 'line1\nline2\nline3\nline4\n' })
    expect(await expandContextRef(root, 'folder:src')).toEqual({ ok: true, label: '@folder:src', content: 'src/a.ts\nsrc/b.ts' })
    expect(await expandContextRef(root, 'binary.dat')).toMatchObject({ ok: false })
  })

  it('saves pasted image data URLs into the store attachments folder', async () => {
    const store = tempDir()
    const saved = await saveImageAttachment(store, 'data:image/png;base64,iVBORw0KGgo=', 'Screenshot 1.png')
    expect(saved.ok).toBe(true)
    expect(saved.name).toBe('Screenshot-1.png')
    expect(saved.path && existsSync(saved.path)).toBe(true)
    expect(await saveImageAttachment(store, 'data:text/plain;base64,aGk=')).toMatchObject({ ok: false })
    expect(await saveImageAttachment(store, 'not-a-data-url')).toMatchObject({ ok: false })
  })

  it('refuses traversal outside the workspace and missing files', async () => {
    const root = tempDir()
    writeFileSync(join(root, 'ok.txt'), 'ok')
    expect(await expandContextRef(root, '../outside.txt')).toMatchObject({ ok: false })
    expect(await expandContextRef(root, 'missing.txt')).toMatchObject({ ok: false })
  })

  it('expands an explicitly dropped folder outside the workspace without reading files', async () => {
    const root = tempDir()
    const dropped = join(root, 'Dropped Notes')
    mkdirSync(join(dropped, 'nested'), { recursive: true })
    writeFileSync(join(dropped, 'a.txt'), 'private content')
    writeFileSync(join(dropped, 'nested/b.txt'), 'more')
    const expanded = await expandDroppedFolder(dropped)
    expect(expanded).toEqual({
      ok: true,
      label: '@folder:Dropped Notes',
      content: 'a.txt\nnested/b.txt'
    })
    expect(expanded.content).not.toContain('private content')
    expect(await expandDroppedFolder(join(dropped, 'a.txt'))).toMatchObject({ ok: false })
  })
})

describe('composer mention menu', () => {
  const base = {
    value: 'check @sr',
    onChange: () => undefined,
    onSubmit: () => undefined,
    busy: false,
    modes: DEFAULT_MODES,
    onModesChange: () => undefined,
    capability: null,
    models: [],
    activeModelId: null,
    files: ['src/app.ts', 'README.md']
  }

  it('shows matching workspace files while typing @', () => {
    const markup = renderToStaticMarkup(createElement(Composer, base))
    expect(markup).toContain('data-testid="mention-menu"')
    expect(markup).toContain('data-path="src/app.ts"')
    expect(markup).not.toContain('data-path="README.md"')
  })

  it('hides the mention menu after whitespace ends the token', () => {
    const markup = renderToStaticMarkup(createElement(Composer, { ...base, value: '@src/app.ts ' }))
    expect(markup).not.toContain('data-testid="mention-menu"')
  })
})
