import { describe, expect, it } from 'vitest'
import {
  attachmentLocationLabel,
  composerAttachmentLocation,
  sanitizeUserAttachments,
  shortenHomePath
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
