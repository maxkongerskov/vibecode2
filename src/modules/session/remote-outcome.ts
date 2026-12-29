import type { InstrumentPhase } from '@modules/instrument'

/**
 * Map the desk's terminal outcome to the ACP prompt stopReason. Only a clean
 * `stop` is `end_turn`; caps/timeouts/errors stay explicitly non-success.
 */
export function acpStopReasonForOutcome(phase: InstrumentPhase, reason: string | null | undefined): string {
  const text = reason ?? ''
  if (phase === 'interrupted' || text === 'cancelled') return 'cancelled'
  if (phase === 'done' && text === 'stop') return 'end_turn'
  if (/length|max[_-]?tokens|truncat/i.test(text)) return 'max_tokens'
  if (/iteration cap|tool call limit|budget|max[ _-]?(steps|turns|iterations)/i.test(text)) return 'max_turn_requests'
  return 'refusal'
}
