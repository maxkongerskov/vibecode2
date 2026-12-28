// Recorded sidecar transcripts for the #/gallery gate. The same files feed the
// round-trip tests (fixtures/transcripts/*.jsonl), so the gallery shows exactly what
// the engine emits.
import { kindOf, parseServerLine, type EventMessage } from '@modules/protocol'
import type { GalleryFixture } from '@modules/transcript'
import approvalTurn from '../../../fixtures/transcripts/approval-turn.jsonl?raw'
import cancelTurn from '../../../fixtures/transcripts/cancel-turn.jsonl?raw'
import errorTurn from '../../../fixtures/transcripts/error-turn.jsonl?raw'
import questionTurn from '../../../fixtures/transcripts/question-turn.jsonl?raw'
import textTurn from '../../../fixtures/transcripts/text-turn.jsonl?raw'
import toolTurn from '../../../fixtures/transcripts/tool-turn.jsonl?raw'

/** Keep only the engine events of a recorded transcript (recordings also carry replies). */
export function parseFixtureEvents(raw: string): EventMessage[] {
  const events: EventMessage[] = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const message = parseServerLine(trimmed)
    if (kindOf(message) === 'event') events.push(message as EventMessage)
  }
  return events
}

const SOURCES: { id: string; title: string; raw: string }[] = [
  { id: 'tool-turn', title: 'Tool turn', raw: toolTurn },
  { id: 'text-turn', title: 'Text turn', raw: textTurn },
  { id: 'approval-turn', title: 'Approval turn', raw: approvalTurn },
  { id: 'question-turn', title: 'Question turn', raw: questionTurn },
  { id: 'cancel-turn', title: 'Cancel turn', raw: cancelTurn },
  { id: 'error-turn', title: 'Error turn', raw: errorTurn }
]

/** The approval-turn recording starts after the decision; slice it at approval.requested
 *  so the gallery can also review the pending (blocked-on-you) state. */
function pendingApprovalSlice(raw: string): EventMessage[] {
  const events = parseFixtureEvents(raw)
  const index = events.findIndex((event) => event.type === 'approval.requested')
  return index === -1 ? events : events.slice(0, index + 1)
}

export const galleryFixtures: GalleryFixture[] = [
  ...SOURCES.map((source) => ({ id: source.id, title: source.title, events: parseFixtureEvents(source.raw) })),
  { id: 'approval-pending', title: 'Approval pending', events: pendingApprovalSlice(approvalTurn) }
]
