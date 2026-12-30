import { describe, expect, it } from 'vitest'
import {
  applyEvent,
  buildChatView,
  emptyTranscript,
  isNearBottom,
  pinToBottom,
  summarizeToolRun
} from '@modules/transcript'

function toolStarted(state: ReturnType<typeof emptyTranscript>, id: string, name: string, label = name) {
  return applyEvent(state, { type: 'tool.started', id, name, label }, 1)
}

describe('chat render model', () => {
  it('builds turns with stable tool runs (across hidden thinking), file cards before footers', () => {
    let state = emptyTranscript()
    state = applyEvent(state, { type: 'turn.started', turnId: 't1' }, 0)
    state = applyEvent(state, { type: 'message.user', id: 'u1', content: 'Edit notes', timestamp: '2026-12-30T10:00:00Z' }, 1)
    state = toolStarted(state, 'c1', 'read_file', 'Read notes.txt')
    state = applyEvent(state, {
      type: 'tool.result',
      invocation: { id: 'c1', name: 'read_file', arguments: JSON.stringify({ path: 'notes.txt' }) },
      result: { content: 'old', isError: false, mutatedPaths: [] }
    }, 2)
    state = applyEvent(state, { type: 'thinking.delta', text: 'Now edit.' }, 3)
    state = toolStarted(state, 'c2', 'edit_file', 'Edit notes.txt')
    state = applyEvent(state, {
      type: 'tool.result',
      invocation: { id: 'c2', name: 'edit_file', arguments: JSON.stringify({ path: 'notes.txt', edits: '<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE' }) },
      result: { content: 'edited', isError: false, mutatedPaths: ['notes.txt'] }
    }, 4)
    state = applyEvent(state, { type: 'message.assistant', id: 'a1', content: 'Updated.', toolCalls: [], timestamp: '2026-12-30T10:00:02Z' }, 5)
    state = applyEvent(state, { type: 'turn.finished', reason: 'stop' }, 6)

    const view = buildChatView(state, { verbose: 'standard', focus: false })
    expect(view.verbosity).toBe('standard')
    expect(view.turns).toHaveLength(1)
    const turn = view.turns[0]!
    expect(turn.items.map((item) => item.kind)).toEqual(['block', 'tool-run', 'block'])
    const run = turn.items[1]!
    expect(run.kind).toBe('tool-run')
    if (run.kind === 'tool-run') {
      expect(run.tools.map((tool) => tool.callId)).toEqual(['c1', 'c2'])
      expect(run.members.some((member) => member.kind === 'thinking')).toBe(true)
    }
    expect(turn.fileChanges).toHaveLength(1)
    expect(turn.fileChanges[0]).toMatchObject({ path: 'notes.txt', additions: 1, deletions: 1 })
    expect(turn.footers).toHaveLength(1)
    expect(turn.copyText).toBe('Updated.')
    expect(turn.answerTimestamp).toBe('2026-12-30T10:00:02Z')
  })

  it('folds separate tool runs in one turn into one work summary even across a build notice', () => {
    let state = emptyTranscript()
    state = applyEvent(state, { type: 'turn.started', turnId: 't1' }, 0)
    state = toolStarted(state, 'w1', 'write_file', 'Write notes.txt')
    state = applyEvent(state, {
      type: 'tool.result',
      invocation: { id: 'w1', name: 'write_file', arguments: JSON.stringify({ path: 'notes.txt', content: 'a\n' }) },
      result: { content: 'ok', isError: false, mutatedPaths: ['notes.txt'] }
    }, 1)
    state = applyEvent(state, { type: 'build.skipped', reason: 'No build manifest' }, 2)
    state = toolStarted(state, 'r1', 'read_file', 'Read notes.txt')
    state = applyEvent(state, {
      type: 'tool.result',
      invocation: { id: 'r1', name: 'read_file', arguments: JSON.stringify({ path: 'notes.txt' }) },
      result: { content: 'a', isError: false, mutatedPaths: [] }
    }, 3)
    const view = buildChatView(state, { verbose: 'standard', focus: false })
    const runs = view.turns[0]!.items.filter((item) => item.kind === 'tool-run')
    expect(runs).toHaveLength(1)
    if (runs[0]?.kind === 'tool-run') {
      expect(summarizeToolRun([runs[0].tools[0]!, runs[0].tools[1]!]).text).toBe('Created notes.txt, read notes.txt')
    }
    // Skipped build guards are developer detail; hidden in Standard/Quiet, visible in Verbose.
    expect(view.turns[0]!.items.some((item) => item.kind === 'block' && item.block.kind === 'build-guard')).toBe(false)
    const verbose = buildChatView(state, { verbose: 'verbose', focus: false })
    expect(verbose.turns[0]!.items.some((item) => item.kind === 'block' && item.block.kind === 'build-guard')).toBe(true)
  })

  it('quiet mode keeps tool receipts as blocks and hides file cards/footers cancelled', () => {
    let state = emptyTranscript()
    state = applyEvent(state, { type: 'turn.started', turnId: 't1' }, 0)
    state = toolStarted(state, 'c1', 'write_file', 'Write notes.txt')
    state = applyEvent(state, {
      type: 'tool.result',
      invocation: { id: 'c1', name: 'write_file', arguments: JSON.stringify({ path: 'notes.txt', content: 'a\nb' }) },
      result: { content: 'ok', isError: false, mutatedPaths: ['notes.txt'] }
    }, 1)
    const quiet = buildChatView(state, { verbose: 'quiet', focus: false })
    expect(quiet.turns[0]!.fileChanges).toEqual([])
    expect(quiet.turns[0]!.items[0]).toMatchObject({ kind: 'block' })
    const standard = buildChatView(state, { verbose: 'standard', focus: false })
    expect(standard.turns[0]!.fileChanges).toHaveLength(1)
    expect(summarizeToolRun(standard.turns[0]!.items[0]!.kind === 'tool-run' ? [standard.turns[0]!.items[0]!.tools[0]!] : [])).toMatchObject({
      text: 'Created notes.txt',
      additions: 2,
      deletions: 0
    })
  })
})

describe('scroll follow policy', () => {
  it('detects near-bottom and pins the scroller', () => {
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 700, clientHeight: 300 })).toBe(true)
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 500, clientHeight: 300 })).toBe(false)
    const scroller = { scrollHeight: 1000, scrollTop: 0 }
    pinToBottom(scroller)
    expect(scroller.scrollTop).toBe(1000)
  })
})
