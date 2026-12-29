import { describe, expect, it } from 'vitest'
import { acpStopReasonForOutcome } from '../src/modules/session/remote-outcome'

describe('ACP terminal outcome mapping', () => {
  it('maps only clean stop to end_turn and keeps caps, errors and timeouts non-successful', () => {
    expect(acpStopReasonForOutcome('done', 'stop')).toBe('end_turn')
    expect(acpStopReasonForOutcome('interrupted', 'cancelled')).toBe('cancelled')
    expect(acpStopReasonForOutcome('error', 'error: HTTP 400')).toBe('refusal')
    expect(acpStopReasonForOutcome('error', 'tool call limit (24)')).toBe('max_turn_requests')
    expect(acpStopReasonForOutcome('error', 'iteration cap (16)')).toBe('max_turn_requests')
    expect(acpStopReasonForOutcome('error', 'length')).toBe('max_tokens')
    expect(acpStopReasonForOutcome('error', 'timeout waiting for model')).toBe('refusal')
    expect(acpStopReasonForOutcome('done', 'completed')).toBe('refusal')
    expect(acpStopReasonForOutcome('idle', null)).toBe('refusal')
  })
})
