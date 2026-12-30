// Desktop IPC + protocol metadata for user attachments. The engine receives the expanded
// prompt text (and vision paths); the transcript receives a small display record so an
// attached folder renders as the same card the user attached to the input card.
import type { AttachmentKind, UserAttachment } from './generated'

export const MAX_ATTACHMENTS = 16
export const MAX_ATTACHMENT_IMAGES = 4
export const MAX_ATTACHMENT_CHARS = 48_000
export const MAX_CLIPBOARD_BYTES = 12 * 1024 * 1024
export const MAX_USER_ATTACHMENTS = 4

export interface WorkspaceAttachment {
  /** Local identity for removal/deduplication. Only vision inputs travel as paths. */
  path: string
  name: string
  kind: 'file' | 'image' | 'folder'
  /** Project-relative path or the selected name for items outside the project. */
  label: string
  content?: string
  detail?: string
}

export type AttachmentResult = WorkspaceAttachment | { error: string }

const ATTACHMENT_KINDS: ReadonlySet<string> = new Set(['image', 'folder', 'file'])

/** Narrow untrusted attachment metadata before it reaches the engine or the store. */
export function sanitizeUserAttachments(raw: unknown, max = MAX_USER_ATTACHMENTS): UserAttachment[] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > max) return null
  const cleaned: UserAttachment[] = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null
    const record = entry as Record<string, unknown>
    const kind = typeof record.kind === 'string' && ATTACHMENT_KINDS.has(record.kind) ? (record.kind as AttachmentKind) : null
    if (!kind) return null
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    if (!name || name.length > 300) return null
    let path: string | undefined
    if (record.path !== undefined) {
      if (typeof record.path !== 'string') return null
      const trimmed = record.path.trim()
      if (!trimmed || trimmed.length > 2000 || trimmed.includes('\0')) return null
      path = trimmed
    }
    cleaned.push({ kind, name, ...(path ? { path } : {}) })
  }
  return cleaned
}

/** `/Users/me/Desktop/Notes` → `~/Desktop/Notes` (best-effort; display only). */
export function shortenHomePath(rawPath: string | undefined): string {
  const trimmed = (rawPath ?? '').trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (trimmed === '~') return '~'
  const home = /^(\/Users\/[^/]+|\/home\/[^/]+)(?=\/|$)/.exec(trimmed)
  return home ? `~${trimmed.slice(home[0].length)}` : trimmed
}

/** Parent location shown under a sent folder card: `~/Desktop`. */
export function attachmentLocationLabel(rawPath: string | undefined): string {
  const short = shortenHomePath(rawPath)
  if (!short) return ''
  const slash = short.lastIndexOf('/')
  if (slash <= 0) return ''
  return short.slice(0, slash) || '/'
}

/** Composer tile subtitle follows Claude Desktop's compact parent label: `Desktop`. */
export function composerAttachmentLocation(rawPath: string | undefined): string {
  const parent = attachmentLocationLabel(rawPath)
  if (!parent) return ''
  if (parent === '~') return 'Home'
  return parent.startsWith('~/') ? parent.slice(2) : parent.replace(/^\//, '')
}
