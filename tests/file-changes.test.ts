import { describe, expect, it } from 'vitest'
import { deriveTurnFileChanges } from '@modules/transcript'
import type { ToolBlock, TranscriptBlock } from '@modules/transcript'

function tool(overrides: Partial<ToolBlock>): ToolBlock {
  return {
    kind: 'tool',
    id: `tool-${overrides.callId ?? 'c1'}`,
    turnId: 't1',
    callId: 'c1',
    name: 'write_file',
    label: 'Write file',
    state: 'ok',
    mutatedPaths: ['notes.txt'],
    ...overrides
  }
}

describe('file-change summaries from tool results', () => {
  it('builds a +N diff and stats for a new write_file', () => {
    const changes = deriveTurnFileChanges(
      [
        tool({
          arguments: JSON.stringify({ path: 'notes.txt', content: 'Title\n\n- one\n- two\n' }),
          mutatedPaths: ['notes.txt']
        })
      ],
      't1'
    )
    expect(changes).toEqual([
      expect.objectContaining({
        path: 'notes.txt',
        turnId: 't1',
        additions: 4,
        deletions: 0,
        created: true
      })
    ])
    expect(changes[0]?.diff).toContain('+Title')
    expect(changes[0]?.diff).toContain('+- two')
  })

  it('parses edit_file SEARCH/REPLACE blocks into +/- stats and diff lines', () => {
    const edits = [
      'notes.txt',
      '<<<<<<< SEARCH',
      '# Old title',
      'keep this',
      '=======',
      '# New title',
      'keep this too',
      '>>>>>>> REPLACE'
    ].join('\n')
    const changes = deriveTurnFileChanges(
      [
        tool({
          name: 'edit_file',
          arguments: JSON.stringify({ path: 'notes.txt', edits }),
          mutatedPaths: ['notes.txt']
        })
      ],
      't1'
    )
    expect(changes[0]).toMatchObject({
      path: 'notes.txt',
      additions: 2,
      deletions: 2,
      created: false
    })
    expect(changes[0]?.diff).toContain('-# Old title')
    expect(changes[0]?.diff).toContain('+# New title')
  })

  it('aggregates multiple edits to the same file into one card and ignores failed tools', () => {
    const blocks: TranscriptBlock[] = [
      tool({
        id: 'tool-a',
        callId: 'a',
        name: 'write_file',
        arguments: JSON.stringify({ path: 'notes.txt', content: 'one\n' }),
        mutatedPaths: ['notes.txt']
      }),
      tool({
        id: 'tool-b',
        callId: 'b',
        name: 'edit_file',
        arguments: JSON.stringify({
          path: 'notes.txt',
          edits: '<<<<<<< SEARCH\none\n=======\none\ntwo\n>>>>>>> REPLACE'
        }),
        mutatedPaths: ['notes.txt']
      }),
      tool({
        id: 'tool-c',
        callId: 'c',
        name: 'edit_file',
        state: 'error',
        isError: true,
        arguments: JSON.stringify({ path: 'notes.txt', edits: '' }),
        mutatedPaths: ['notes.txt']
      })
    ]
    const changes = deriveTurnFileChanges(blocks, 't1')
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ additions: 3, deletions: 1 })
  })
})
