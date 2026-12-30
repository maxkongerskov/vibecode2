// Workspace file index and @context expansion for the composer. Main owns all reads:
// paths resolve inside the bound project/worktree only, text is bounded, binary files
// are refused, and git diff/folder expansions have explicit caps.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, join, relative, resolve, sep } from 'node:path'
import { MAX_ATTACHMENT_CHARS, MAX_CLIPBOARD_BYTES } from '@modules/protocol'

const run = promisify(execFile)

export const MAX_INDEX_FILES = 500
export const MAX_CONTEXT_CHARS = MAX_ATTACHMENT_CHARS
const MAX_SOURCE_BYTES = 512 * 1024
export const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'out', 'build', '.build', '.next', '.cache'])

export interface ContextExpansion {
  ok: boolean
  label: string
  content?: string
  error?: string
}

async function inside(root: string, candidate: string): Promise<string | null> {
  try {
    const realRoot = await realpath(root)
    const realCandidate = await realpath(candidate)
    if (realCandidate !== realRoot && !realCandidate.startsWith(`${realRoot}${sep}`)) return null
    return realCandidate
  } catch {
    return null
  }
}

function looksBinary(buffer: Buffer): boolean {
  const stop = Math.min(buffer.length, 8192)
  for (let index = 0; index < stop; index += 1) {
    if (buffer[index] === 0) return true
  }
  return false
}

function truncate(text: string, limit = MAX_CONTEXT_CHARS): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false }
  return { text: `${text.slice(0, limit)}\n… [truncated — ${text.length - limit} characters omitted]`, truncated: true }
}

async function gitFiles(root: string): Promise<string[] | null> {
  try {
    const { stdout } = await run('git', ['-C', root, 'ls-files', '-z'], { timeout: 4000, maxBuffer: 4 * 1024 * 1024 })
    return stdout
      .split('\0')
      .map((entry) => entry.trim())
      .filter(Boolean)
  } catch {
    return null
  }
}

async function walkFiles(root: string, dir = root, prefix = '', out: string[] = []): Promise<string[]> {
  if (out.length >= MAX_INDEX_FILES) return out
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (out.length >= MAX_INDEX_FILES) break
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      await walkFiles(root, join(dir, entry.name), prefix ? `${prefix}/${entry.name}` : entry.name, out)
    } else if (entry.isFile()) {
      out.push(prefix ? `${prefix}/${entry.name}` : entry.name)
    }
  }
  return out
}

/** Bounded list of workspace-relative files for the `@` picker. */
export async function listProjectFiles(projectRoot: string): Promise<string[]> {
  const resolved = resolve(projectRoot)
  const tracked = await gitFiles(resolved)
  const files = tracked && tracked.length > 0 ? tracked : await walkFiles(resolved)
  return files.slice(0, MAX_INDEX_FILES)
}

async function readTextFile(root: string, relativePath: string): Promise<{ path: string; text: string } | { error: string }> {
  const candidate = resolve(root, relativePath)
  const real = await inside(root, candidate)
  if (!real) return { error: `'${relativePath}' is outside the project.` }
  try {
    const info = await stat(real)
    if (!info.isFile()) return { error: `'${relativePath}' is not a file.` }
    if (info.size > MAX_SOURCE_BYTES) return { error: `'${relativePath}' is too large to attach.` }
    const buffer = await readFile(real)
    if (looksBinary(buffer)) return { error: `'${relativePath}' is binary and cannot be attached as text.` }
    return { path: real, text: buffer.toString('utf8') }
  } catch {
    return { error: `'${relativePath}' could not be read.` }
  }
}

/**
 * Expand one `@` context ref inside the project root:
 *   file:path[:start-end] | path | folder:path | diff | staged
 */
export async function expandContextRef(projectRoot: string, raw: string): Promise<ContextExpansion> {
  const root = resolve(projectRoot)
  const ref = raw.trim().replace(/^@/, '')
  if (!ref) return { ok: false, label: '@', error: 'Empty context reference.' }
  const lower = ref.toLowerCase()

  if (lower === 'diff' || lower === 'staged') {
    const args = ['-C', root, 'diff', '--no-color', '--no-ext-diff']
    if (lower === 'staged') args.push('--cached')
    try {
      const { stdout } = await run('git', args, { timeout: 5000, maxBuffer: 8 * 1024 * 1024 })
      if (!stdout.trim()) return { ok: true, label: `@${lower}`, content: '(no changes)' }
      return { ok: true, label: `@${lower}`, content: truncate(stdout.trimEnd()).text }
    } catch {
      return { ok: false, label: `@${lower}`, error: 'Not a git repository or git diff failed.' }
    }
  }

  if (lower.startsWith('folder:')) {
    const dir = ref.slice('folder:'.length).trim().replace(/^\/+|\/+$/g, '')
    const target = resolve(root, dir || '.')
    const real = await inside(root, target)
    if (!real) return { ok: false, label: `@${ref}`, error: 'Folder is outside the project.' }
    const files = await walkFiles(real)
    const listed = files.slice(0, 200)
    const lines = listed.map((file) => (dir ? `${dir}/${file}` : file))
    if (files.length > listed.length) lines.push(`… ${files.length - listed.length} more files`)
    return { ok: true, label: `@${ref}`, content: lines.join('\n') || '(empty folder)' }
  }

  let target = ref
  let range: { start: number; end: number } | null = null
  if (lower.startsWith('file:')) {
    target = ref.slice('file:'.length).trim()
    const match = /^(.*):(\d+)(?:-(\d+))?$/.exec(target)
    if (match) {
      target = match[1]!
      const start = Math.max(1, Number(match[2]))
      const end = match[3] ? Math.max(start, Number(match[3])) : start
      range = { start, end }
    }
  }

  const read = await readTextFile(root, target)
  if ('error' in read) {
    // A bare ref may be a folder path; treat it as a folder listing before failing.
    if (!lower.startsWith('file:')) {
      try {
        const candidate = resolve(root, target)
        const real = await inside(root, candidate)
        if (real && (await stat(real)).isDirectory()) {
          return expandContextRef(projectRoot, `folder:${target}`)
        }
      } catch {
        // fall through to the original read error
      }
    }
    return { ok: false, label: `@${ref}`, error: read.error }
  }

  let text = read.text
  if (range) {
    const lines = text.split('\n')
    text = lines.slice(range.start - 1, range.end).join('\n')
  }
  const label = range ? `@${target}:${range.start}${range.end !== range.start ? `-${range.end}` : ''}` : `@${target}`
  const body = truncate(text)
  return { ok: true, label, content: body.text }
}

/**
 * Expand a folder explicitly dropped/attached by the user (may live outside the bound
 * project). Returns a bounded file listing; never reads file contents.
 */
export async function expandDroppedFolder(rawPath: string): Promise<ContextExpansion> {
  const input = rawPath.trim()
  if (!input) return { ok: false, label: '@folder', error: 'Empty folder path.' }
  const target = resolve(input)
  try {
    const real = await realpath(target)
    const info = await stat(real)
    if (!info.isDirectory()) return { ok: false, label: `@folder:${basename(real)}`, error: 'Not a folder.' }
    const files = await walkFiles(real)
    const listed = files.slice(0, 200)
    const lines = listed.map((file) => file)
    if (files.length > listed.length) lines.push(`… ${files.length - listed.length} more files`)
    return { ok: true, label: `@folder:${basename(real)}`, content: lines.join('\n') || '(empty folder)' }
  } catch {
    return { ok: false, label: `@folder:${basename(target)}`, error: 'Folder could not be read.' }
  }
}

/** Relative path helper for UI labels. */
export function workspaceRelative(root: string, absolute: string): string {
  const rel = relative(resolve(root), absolute).split(sep).join('/')
  return rel || basename(absolute)
}

const ATTACHMENT_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'image/bmp': '.bmp',
  'image/tiff': '.tiff'
}

/** Save a pasted/dropped image data URL into VibeCode2's store attachments folder. */
export async function saveImageAttachment(
  storeDir: string,
  dataUrl: string,
  rawName?: string
): Promise<{ ok: boolean; path?: string; name?: string; error?: string }> {
  const match = /^data:([^;,]+);base64,([\s\S]+)$/.exec(dataUrl)
  if (!match) return { ok: false, error: 'Unsupported image data.' }
  return saveImageBytes(storeDir, Buffer.from(match[2]!, 'base64'), match[1]!, rawName)
}

export async function saveImageBytes(
  storeDir: string,
  buffer: Buffer,
  mime: string,
  rawName?: string
): Promise<{ ok: boolean; path?: string; name?: string; error?: string }> {
  const ext = ATTACHMENT_MIME[mime.toLowerCase()]
  if (typeof ext !== 'string') return { ok: false, error: 'Unsupported image type.' }
  if (buffer.length === 0) return { ok: false, error: 'Empty image.' }
  if (buffer.length > MAX_CLIPBOARD_BYTES) return { ok: false, error: 'Image is larger than 12 MB.' }
  const stem = (rawName ?? 'pasted-image').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'pasted-image'
  const name = `${stem}${ext}`
  const dir = join(storeDir, 'attachments')
  const path = join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${name}`)
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(path, buffer, { flag: 'wx', mode: 0o600 })
    return { ok: true, path, name }
  } catch {
    return { ok: false, error: 'Could not save the image attachment.' }
  }
}
