// Rule editor helpers: AgentCore's permissions.json grammar as plain updates. The
// renderer edits a list of rules; the engine remains the evaluator (deny beats ask
// beats allow, prefix rules for run_shell, host globs for the network tools).
import type { PermissionRule, PermissionRuleKind } from './types'
import { suggestedAllowPrefix } from './shell'

export const RULE_KINDS: { id: PermissionRuleKind; label: string; hint: string }[] = [
  { id: 'deny', label: 'Deny', hint: 'Refuse at dispatch — the tool never runs' },
  { id: 'ask', label: 'Ask', hint: 'Always wait for your approval' },
  { id: 'allow', label: 'Allow', hint: 'Run without asking' }
]

/** Tools the rule editor offers first (AgentCore builtin names); custom names are allowed. */
export const RULE_TOOLS: string[] = [
  'run_shell',
  'write_file',
  'edit_file',
  'apply_patch',
  'delete_file',
  'move_file',
  'fetch_url',
  'web_search',
  'ask_user',
  'create_plan',
  'update_todo',
  'exit_plan_mode',
  'task',
  'mcp'
]

export type RuleMatchMode = 'tool' | 'prefix' | 'contains' | 'host'

export const RULE_MATCH_MODES: { id: RuleMatchMode; label: string; placeholder: string; hint: string }[] = [
  { id: 'tool', label: 'Whole tool', placeholder: '', hint: 'Matches any call to the tool' },
  { id: 'prefix', label: 'Command starts with', placeholder: 'git status', hint: 'Equals the prefix or the prefix + a space' },
  { id: 'contains', label: 'Command contains', placeholder: 'rm -rf', hint: 'Case-insensitive substring of the shell command' },
  { id: 'host', label: 'Host matches', placeholder: '*.example.com', hint: 'Glob over fetch_url / web_search hosts' }
]

export interface RuleDraft {
  kind: PermissionRuleKind
  tool: string
  mode: RuleMatchMode
  value: string
}

export const EMPTY_RULE_DRAFT: RuleDraft = { kind: 'allow', tool: 'run_shell', mode: 'prefix', value: '' }

export type RuleBuildResult = { ok: true; rule: PermissionRule } | { ok: false; error: string }

/** Validate the editor draft into one AgentCore rule (or a plain-language error). */
export function buildRule(draft: RuleDraft): RuleBuildResult {
  const tool = draft.tool.trim()
  const value = draft.value.trim()
  if (!tool) return { ok: false, error: 'Pick a tool to match.' }
  if (tool.length > 120) return { ok: false, error: 'Tool name is too long.' }
  if (draft.mode !== 'tool' && !value) return { ok: false, error: 'Add the text to match.' }
  if (value.length > 400) return { ok: false, error: 'Match text is too long.' }
  const rule: PermissionRule = { kind: draft.kind, tool }
  if (draft.mode === 'prefix') rule.ruleContent = value
  else if (draft.mode === 'contains') rule.commandContains = value
  else if (draft.mode === 'host') rule.ruleContent = value
  return { ok: true, rule }
}

/** Stable identity of one rule (field order fixed) so the editor can dedupe. */
export function ruleKey(rule: PermissionRule): string {
  return [
    rule.kind,
    rule.tool ?? '',
    rule.commandContains ?? '',
    rule.ruleContent ?? '',
    rule.commandPrefix ?? '',
    rule.host ?? '',
    rule.domain ?? ''
  ].join('\u0000')
}

export function sameRule(a: PermissionRule, b: PermissionRule): boolean {
  return ruleKey(a) === ruleKey(b)
}

/** Add a rule, replacing an identical one (returns a new list). */
export function upsertRule(rules: PermissionRule[], rule: PermissionRule): PermissionRule[] {
  const key = ruleKey(rule)
  let replaced = false
  const next = rules.map((existing) => {
    if (ruleKey(existing) !== key) return existing
    replaced = true
    return rule
  })
  return replaced ? next : [...rules, rule]
}

export function removeRuleAt(rules: PermissionRule[], index: number): PermissionRule[] {
  return rules.filter((_, i) => i !== index)
}

/**
 * The "Always allow <prefix>" suggestion for a pending shell approval, mirroring
 * PermissionRules.suggestions(forShellCommand:) — allow rule for the stable prefix;
 * no suggestion for dangerous commands. Non-shell approvals get none.
 */
export function suggestionForApproval(toolName: string, command: string | undefined): PermissionRule | null {
  const shellTool = toolName === 'run_shell' || toolName === 'run_shell_command' || toolName === 'Bash'
  if (!shellTool) return null
  const prefix = suggestedAllowPrefix(command)
  if (!prefix) return null
  return { kind: 'allow', tool: 'run_shell', ruleContent: prefix }
}

export function suggestionLabel(rule: PermissionRule): string {
  return `Always allow ${rule.ruleContent ?? rule.commandContains ?? rule.tool ?? 'tool'}`
}

export function ruleKindLabel(kind: PermissionRuleKind): string {
  return RULE_KINDS.find((entry) => entry.id === kind)?.label ?? kind
}

/** One-line description of what a rule matches, in AgentCore's own vocabulary. */
export function describeRule(rule: PermissionRule): string {
  const tool = rule.tool ?? 'any tool'
  const parts: string[] = []
  const content = rule.ruleContent ?? rule.host ?? rule.domain ?? rule.commandPrefix
  if (content) parts.push(`matches "${content}"`)
  if (rule.commandContains) parts.push(`command contains "${rule.commandContains}"`)
  return parts.length === 0 ? `${tool} · every call` : `${tool} · ${parts.join(' · ')}`
}
