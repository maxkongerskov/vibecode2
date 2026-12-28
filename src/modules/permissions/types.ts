// Permission records as the renderer sees them (PLAN Phase 7). Structural copies of the
// workspace store's shapes — the renderer never imports main-side store code.

import type { PermissionRule as ProtocolPermissionRule, RuleKind } from '@modules/protocol'

/** AgentCore permissions.json rule kind. */
export type PermissionRuleKind = RuleKind

/**
 * One permission rule in AgentCore's own grammar (`permissions.json` v1): the tool it
 * names plus a criterion — `ruleContent` is a shell command prefix / host glob / path
 * glob, `commandContains` is a shell substring; `commandPrefix`/`host`/`domain` are the
 * engine's accepted aliases for `ruleContent`.
 */
export type PermissionRule = ProtocolPermissionRule

export type BlockedOutcome = 'denied' | 'ask_denied'

/** One line of the recently-blocked log (mirrors AgentCore's BlockedActionLog). */
export interface BlockedEntry {
  id: string
  timestamp: string
  tool: string
  subject: string
  /** `denied` — refused at dispatch (rule / plan / ask gate); `ask_denied` — the user said no. */
  outcome: BlockedOutcome
  reason: string
  projectRoot: string
  sessionId?: string
}
