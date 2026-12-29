import { describe, expect, it } from 'vitest'
import { approvalDecisionFromRemote, patchDecisionFromRemote } from '../src/modules/session/remote-decision'

describe('remote decisions', () => {
  it('keeps approval and patch decisions typed at the ACP boundary', () => {
    expect(approvalDecisionFromRemote('once')).toBe('once')
    expect(approvalDecisionFromRemote('always')).toBe('always')
    expect(approvalDecisionFromRemote('never')).toBe('never')
    expect(approvalDecisionFromRemote('deny')).toBe('deny')
    expect(approvalDecisionFromRemote('acceptAll')).toBeNull()
    expect(approvalDecisionFromRemote('rejectAll')).toBeNull()
    expect(approvalDecisionFromRemote('')).toBeNull()

    expect(patchDecisionFromRemote('acceptAll')).toBe('acceptAll')
    expect(patchDecisionFromRemote('rejectAll')).toBe('rejectAll')
    expect(patchDecisionFromRemote('deny')).toBeNull()
    expect(patchDecisionFromRemote('once')).toBeNull()
    expect(patchDecisionFromRemote('')).toBeNull()
  })
})
