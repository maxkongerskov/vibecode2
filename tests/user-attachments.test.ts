import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { attachmentInput, attachmentTiles } from '@modules/composer'
import { prepareAttachment } from '@modules/projects'
import { sanitizeCommand } from '@modules/engine-bridge'
import { sidecarBinary } from './helpers/sidecar-harness'
import {
  MAX_ATTACHMENT_CHARS,
  MAX_CLIPBOARD_BYTES,
  attachmentLocationLabel,
  composerAttachmentLocation,
  sanitizeUserAttachments,
  shortenHomePath,
  type AttachmentResult
} from '@modules/protocol'

describe('user attachment presentation metadata', () => {
  it('shortens home-relative paths for chat cards and composer tiles', () => {
    expect(shortenHomePath('/Users/maxkongerskov/Desktop/Claude Desktop Demo/')).toBe('~/Desktop/Claude Desktop Demo')
    expect(attachmentLocationLabel('/Users/maxkongerskov/Desktop/Claude Desktop Demo')).toBe('~/Desktop')
    expect(composerAttachmentLocation('/Users/maxkongerskov/Desktop/Claude Desktop Demo')).toBe('Desktop')
    expect(attachmentLocationLabel('/tmp/notes')).toBe('/tmp')
    expect(composerAttachmentLocation('/tmp/notes')).toBe('tmp')
    expect(attachmentLocationLabel(undefined)).toBe('')
    expect(composerAttachmentLocation('/Users/me')).toBe('')
  })

  it('sanitizes display metadata and rejects malformed entries', () => {
    expect(sanitizeUserAttachments(undefined)).toEqual([])
    expect(
      sanitizeUserAttachments([{ kind: 'folder', name: ' Notes ', path: ' /Users/me/Desktop/Notes ' }])
    ).toEqual([{ kind: 'folder', name: 'Notes', path: '/Users/me/Desktop/Notes' }])
    expect(sanitizeUserAttachments([{ kind: 'image', name: 'shot.png' }])).toEqual([
      { kind: 'image', name: 'shot.png' }
    ])
    expect(sanitizeUserAttachments([{ kind: 'folder', name: '' }])).toBeNull()
    expect(sanitizeUserAttachments([{ kind: 'archive', name: 'x.zip' }])).toBeNull()
    expect(sanitizeUserAttachments([{ kind: 'folder', name: 'Notes', path: 42 }])).toBeNull()
    expect(sanitizeUserAttachments(Array.from({ length: 5 }, () => ({ kind: 'folder', name: 'x' })))).toBeNull()
  })
})

function accepted(input: AttachmentResult) {
  if ('error' in input) throw new Error(input.error)
  return input
}

const temporary: string[] = []
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'vc2-attachments-'))
  temporary.push(dir)
  const root = join(dir, 'project')
  mkdirSync(root)
  const pick = (source: Parameters<typeof prepareAttachment>[0]) => prepareAttachment(source, root, dir, sidecarBinary())
  return { root, dir, pick }
}

afterEach(() => {
  for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true })
})

describe('file attachments', () => {
  it('sends the selected text, keeps absolute paths out of the prompt and does not expand references inside files', async () => {
    const { root, dir, pick } = fixture()
    writeFileSync(join(dir, 'spec.weird'), 'ÆØÅ 📎 \n@diff\n')
    writeFileSync(join(root, 'Makefile'), 'all: demo')
    const external = accepted(await pick(join(dir, 'spec.weird')))
    const local = accepted(await pick(join(root, 'Makefile')))
    const pasted = accepted(await pick({ name: 'data.csv', bytes: Buffer.from('\ufeffid,name\n1,Olivia', 'utf16le') }))
    const input = attachmentInput('Review', [external, local, pasted])
    expect(input.text).toContain('ÆØÅ 📎 \n@diff')
    expect(input.text).toContain('all: demo')
    expect(input.text).toContain('1,Olivia')
    expect(input.text).not.toContain(dir)
    expect(input.images).toBeUndefined()
    expect(input.attachments?.[2]).toEqual({ kind: 'file', name: 'data.csv' })
    const command = { type: 'user.message', displayText: 'Review', ...input }
    expect(sanitizeCommand(command)).toEqual({ ...command, text: command.text.trim() })
    expect(JSON.stringify(input.attachments)).not.toContain('Olivia')
  })

  it('keeps folder listings separate and sends only raster images through vision', async () => {
    const { root, pick } = fixture()
    writeFileSync(join(root, 'notes.txt'), 'unselected content')
    const folder = accepted(await pick(root))
    const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
    const image = accepted(await pick({ name: 'photo.png', bytes }))
    expect(image.kind).toBe('image')
    expect(readFileSync(image.path)).toEqual(bytes)
    const bmp = Buffer.alloc(4 * MAX_ATTACHMENT_CHARS + 1)
    bmp.write('BM')
    bmp.writeUInt32LE(bmp.length, 2)
    writeFileSync(join(root, 'large.bmp'), bmp)
    expect(accepted(await pick(join(root, 'large.bmp'))).kind).toBe('image')
    const input = attachmentInput('Explain', [folder, image], { supportsVision: true })
    expect(input.images).toEqual([image.path])
    expect(input.text).toContain('notes.txt')
    expect(input.text).not.toContain('unselected content')
    expect(() => attachmentInput('Explain', [image], { supportsVision: false })).toThrow(/vision model/)
  })

  it('reads selectable document text via the sandboxed macOS helper', async () => {
    const { pick } = fixture()
    const rtf = accepted(await pick({ name: 'memo.rtf', bytes: Buffer.from('{\\rtf1\\ansi Hello document.}') }))
    expect(rtf).toMatchObject({ kind: 'file', detail: 'Extracted text', content: 'Hello document.' })
    // A single text page with a valid cross-reference table, built entirely in memory.
    const stream = 'BT /F1 12 Tf 10 80 Td (Sample receipt) Tj ET'
    let pdf = '%PDF-1.4\n'
    const offsets = ['0000000000 65535 f ']
    for (const object of [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 250 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
    ]) {
      offsets.push(`${String(pdf.length).padStart(10, '0')} 00000 n `)
      pdf += `${offsets.length - 1} 0 obj\n${object}\nendobj\n`
    }
    pdf += `xref\n0 6\n${offsets.join('\n')}\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`
    const receipt = accepted(await pick({ name: 'sample.PDF', bytes: Buffer.from(pdf) }))
    expect(receipt).toMatchObject({ detail: 'Extracted text', content: expect.stringContaining('Sample receipt') })
  }, 20_000)

  it('bounds text and unsupported binaries and makes limited input explicit', async () => {
    const { root, pick } = fixture()
    writeFileSync(join(root, 'large.log'), 'a'.repeat(MAX_ATTACHMENT_CHARS - 1) + '📎'.repeat(100_000))
    const large = accepted(await pick(join(root, 'large.log')))
    expect(large.detail).toBe('Text excerpt')
    const binary = accepted(await pick({ name: 'sample.xyz', bytes: Buffer.alloc(1024) }))
    expect(binary).toMatchObject({ kind: 'file', detail: 'Binary · byte preview' })
    const input = attachmentInput('Read', [large, binary], { contextLength: 2048 })
    expect(input.text).toContain('First 512 bytes in hex:')
    expect(input.text).toContain('remaining content omitted')
    expect(input.text.length).toBeLessThan(4500)
    expect(large.content).not.toMatch(/[\uD800-\uDBFF]\n/)
    expect(() => attachmentInput('Read', Array(5).fill(large))).toThrow(/up to 4/)
    expect(() => attachmentInput('x'.repeat(4096), [large], { contextLength: 2048 })).toThrow(/little room/)
    expect(await pick({ name: 'too.big', bytes: Buffer.alloc(MAX_CLIPBOARD_BYTES + 1) })).toMatchObject({ error: expect.stringMatching(/12 MB/) })
  })

  it('shows excerpts before sending and preserves the last file’s trailing whitespace', async () => {
    const { pick } = fixture()
    const first = accepted(await pick({ name: 'first.log', bytes: Buffer.alloc(32_000, 65) }))
    const last = accepted(await pick({ name: 'last.log', bytes: Buffer.from('trailing spaces  \n') }))
    const other = accepted(await pick({ name: 'other.log', bytes: Buffer.alloc(29_000, 66) }))
    expect(attachmentTiles('Review', [first, last]).map(t => t.detail)).toEqual(['Text', 'Text'])
    expect(attachmentTiles('Review', [first, other, last]).map(t => t.detail)).toEqual(['Excerpt', 'Excerpt', 'Text'])
    const { text } = attachmentInput('Review', [first, other, last])
    expect(text.match(/remaining content omitted/g)).toHaveLength(2)
    expect(text.trim()).toContain('trailing spaces  \n')
  })

  it('reports missing and linked files instead of silently queuing them', async () => {
    const { root, pick } = fixture()
    const target = join(root, 'text')
    const link = join(root, 'alias')
    expect(await pick(target)).toHaveProperty('error')
    writeFileSync(target, 'fixture')
    symlinkSync(target, link)
    expect(await pick(link)).toHaveProperty('error')
    expect(await pick('relative.txt')).toHaveProperty('error')
  })
})
