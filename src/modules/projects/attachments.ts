// Main-process import of a file explicitly picked by the user or obtained from
// Electron's File handle. Never accept arbitrary project references as picks.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { basename, extname, isAbsolute, relative, sep } from 'node:path'
import { MAX_ATTACHMENT_CHARS, MAX_CLIPBOARD_BYTES, type AttachmentResult } from '@modules/protocol'
import { expandDroppedFolder, saveImageBytes } from './files'

type Source = string | { name: string; bytes: Uint8Array }
const documents = new Set(['pdf', 'doc', 'docx', 'rtf', 'odt'])
const imageExtensions = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'bmp', 'tif', 'tiff'])
const maxImageBytes = 25 * 1024 * 1024 // VisionImageEncoder.maxSourceBytes

function documentText(binary: string, format: string, data: Buffer): Promise<string | undefined> {
  if (process.platform !== 'darwin') return Promise.resolve(undefined)
  return new Promise(resolve => {
    const profile = '(version 1)(allow default)(deny network*)(deny file-write*)(deny process-fork)'
    const child = execFile('/usr/bin/sandbox-exec', ['-p', profile, binary, '--attachment-text', format], {
      env: { LANG: 'en_US.UTF-8' }, timeout: 8000, killSignal: 'SIGKILL', maxBuffer: 512 * 1024, encoding: 'utf8'
    }, (error, stdout) => resolve(error || !stdout.trim() ? undefined : stdout))
    child.stdin?.on('error', () => resolve(undefined))
    child.stdin?.end(data)
  })
}

function imageMime(data: Buffer, size: number): string | undefined {
  const header = data.subarray(0, 12).toString('hex')
  if (header.startsWith('89504e470d0a1a0a')) return 'image/png'
  if (header.startsWith('ffd8ff')) return 'image/jpeg'
  if (header.startsWith('47494638')) return 'image/gif'
  if (/^52494646.{8}57454250/.test(header)) return 'image/webp'
  if (/^.{8}66747970(?:68656963|68656978|6d696631)/.test(header)) return 'image/heic'
  if (/^(?:49492a00|4d4d002a)/.test(header)) return 'image/tiff'
  if (header.startsWith('424d') && data.length > 26 && data.readUInt32LE(2) === size) return 'image/bmp'
  return undefined
}

function plainText(bytes: Buffer, partial: boolean): string | undefined {
  const bom = bytes.subarray(0, 2).toString('hex')
  const encoding = bom === 'fffe' ? 'utf-16le' : bom === 'feff' ? 'utf-16be' : 'utf-8'
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream: partial })
    // Exclude binary controls while preserving tabs, line endings and form feeds.
    for (const ch of text) if (ch < ' ' && !'\t\r\n\f'.includes(ch)) return undefined
    return text
  } catch {
    return undefined
  }
}

export async function prepareAttachment(
  source: Source, root: string, storeDir: string, binary: string
): Promise<AttachmentResult> {
  const name = basename(typeof source === 'string' ? source : source.name)
  if (!name.trim() || name.length > 300 || name.includes('\0')) return { error: 'Invalid attachment name.' }
  const format = extname(name).slice(1).toLowerCase()
  const path = typeof source === 'string' ? source : `clipboard:${randomUUID()}`
  const rel = typeof source === 'string' ? relative(root, path) : ''
  const label = rel && !isAbsolute(rel) && !rel.startsWith(`..${sep}`) && rel !== '..' ? rel : name
  try {
    let data: Buffer
    let size: number
    if (typeof source === 'string') {
      if (!isAbsolute(source) || source.length > 2000 || source.includes('\0')) return { error: 'Invalid attachment path.' }
      const stat = await lstat(source)
      if (stat.isDirectory()) {
        const folder = await expandDroppedFolder(source)
        if (!folder.ok || folder.content === undefined) return { error: `${name}: could not list this folder.` }
        return { kind: 'folder', path, name, label, content: folder.content, detail: 'Folder listing' }
      }
      if (!stat.isFile()) return { error: `${name}: choose a regular file or folder.` }
      const handle = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      try {
        const opened = await handle.stat()
        if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev) return { error: `${name}: file changed during selection.` }
        size = opened.size
        const read = async (limit: number): Promise<Buffer> => {
          const bytes = Buffer.alloc(Math.min(size, limit))
          let offset = 0
          while (offset < bytes.length) {
            const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
            if (!bytesRead) throw new Error('File changed during selection.')
            offset += bytesRead
          }
          return bytes
        }
        data = await read(documents.has(format) && size <= MAX_CLIPBOARD_BYTES ? size : 4 * MAX_ATTACHMENT_CHARS)
        if (imageMime(data, size) && !imageExtensions.has(format) && size <= MAX_CLIPBOARD_BYTES && size > data.length) {
          data = await read(size)
        }
      } finally { await handle.close() }
    } else {
      if (source.bytes.byteLength > MAX_CLIPBOARD_BYTES) return { error: `${name}: clipboard file exceeds 12 MB.` }
      data = Buffer.from(source.bytes)
      size = data.length
    }
    const mime = imageMime(data, size)
    if (mime) {
      if (size > maxImageBytes) return { error: `${name}: images must be 25 MB or smaller.` }
      if (typeof source === 'string' && imageExtensions.has(format)) return { kind: 'image', path, name, label }
      if (data.length !== size) return { error: `${name}: rename this image with a matching extension or reduce it to 12 MB.` }
      const saved = await saveImageBytes(storeDir, data, mime, name)
      if (!saved.ok || !saved.path) return { error: saved.error ?? `Could not save ${name}.` }
      return { kind: 'image', path: saved.path, name, label }
    }
    const partial = data.length < size
    const doc = documents.has(format) && !partial && size <= MAX_CLIPBOARD_BYTES ? await documentText(binary, format, data) : undefined
    const text = doc ?? (format === 'pdf' && data.toString('ascii', 0, 5) === '%PDF-' ? undefined : plainText(data, partial))
    if (text === undefined) {
      // A bounded byte preview keeps any file attachable without pretending an
      // unknown binary format, encrypted PDF or scan was understood as text.
      const preview = data.subarray(0, 512)
      const detail = documents.has(format)
        ? (size > MAX_CLIPBOARD_BYTES ? 'Over 12 MB · byte preview' : 'No text extracted · byte preview')
        : 'Binary · byte preview'
      const content = `${size} bytes. First ${preview.length} bytes in hex:\n${preview.toString('hex')}`
      return { kind: 'file', path, name, label, content, detail }
    }
    const truncated = partial || text.length > MAX_ATTACHMENT_CHARS
    const detail = truncated ? 'Text excerpt' : doc ? 'Extracted text' : 'Text'
    const content = text.slice(0, MAX_ATTACHMENT_CHARS).replace(/[\uD800-\uDBFF]$/, '') + (truncated ? '\n[Remaining content omitted]' : '')
    return { kind: 'file', path, name, label, content, detail }
  } catch {
    return { error: `${name}: could not read this attachment.` }
  }
}
