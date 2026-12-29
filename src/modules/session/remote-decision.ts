import type { ApprovalDecision, PatchDecision } from '@modules/protocol'

const approvalDecisions: readonly ApprovalDecision[] = ['once', 'always', 'never', 'deny']

/** ACP approval decisions are typed; patch-only values are not valid approvals. */
export function approvalDecisionFromRemote(value: unknown): ApprovalDecision | null {
  return typeof value === 'string' && approvalDecisions.includes(value as ApprovalDecision)
    ? (value as ApprovalDecision)
    : null
}

/** Patch reviews accept only their own two values; a generic `deny` must never become accept. */
export function patchDecisionFromRemote(value: unknown): PatchDecision | null {
  return value === 'acceptAll' || value === 'rejectAll' ? value : null
}
