// Desktop IPC only. The engine still receives user.message text, displayText and images.
export const MAX_ATTACHMENTS = 16
export const MAX_ATTACHMENT_IMAGES = 4
export const MAX_ATTACHMENT_CHARS = 48_000
export const MAX_CLIPBOARD_BYTES = 12 * 1024 * 1024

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
