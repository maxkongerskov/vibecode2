// permissions — renderer-only rule editing, advisory shell classification, and blocked-action
// drafts. Mirrors AgentCore's allow/ask/deny grammar (permissions.json v1) so the rule editor
// writes exactly what the engine reads; the engine remains the sole evaluator.

import './permissions.css'

export type { PermissionRule, PermissionRuleKind, BlockedEntry, BlockedOutcome } from './types'
export { commandPrefix, isDangerousCommand, suggestedAllowPrefix, splitSegments, tokenize } from './shell'
export {
  EMPTY_RULE_DRAFT,
  RULE_KINDS,
  RULE_MATCH_MODES,
  RULE_TOOLS,
  buildRule,
  describeRule,
  removeRuleAt,
  ruleKey,
  ruleKindLabel,
  sameRule,
  suggestionForApproval,
  suggestionLabel,
  upsertRule,
  type RuleBuildResult,
  type RuleDraft,
  type RuleMatchMode
} from './rules'
export {
  blockedFromApproval,
  blockedFromPatch,
  blockedFromToolResult,
  makeBlockedEntry,
  subjectFromArguments,
  type BlockedDraft
} from './blocked'
