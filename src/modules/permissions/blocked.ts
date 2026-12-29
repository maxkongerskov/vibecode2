// Recently-blocked view): VibeCode2 records denials in its own store — approvals the
// user denied at the row and refusals the engine returned at dispatch (rule, plan and
// ask-mode gates). Mirrors AgentCore's BlockedActionLog vocabulary (`denied` |
// `ask_denied`) without writing to VibeCoder's Application Support directory.
import { redactSecrets } from '@modules/protocol'
import type { BlockedEntry, BlockedOutcome } from './types'

export interface BlockedDraft {
  tool: string
  subject: string
  outcome: BlockedOutcome
  reason: string
}

/** Best-effort human subject for a tool call: the command, path, query, or arguments. */
export function subjectFromArguments(argumentsJson: string | undefined, fallback = ''): string {
  const raw = (argumentsJson ?? '').trim()
  if (!raw) return fallback
  try {
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>
      for (const field of ['command', 'path', 'file_path', 'project_path', 'query', 'url', 'description', 'goal']) {
        const value = record[field]
        if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 300)
      }
      const compact = JSON.stringify(parsed)
      return compact.length > 160 ? `${compact.slice(0, 157)}…` : compact
    }
    if (typeof parsed === 'string') return parsed.slice(0, 300)
    return raw.slice(0, 300)
  } catch {
    return raw.slice(0, 300)
  }
}

// Messages the engine returns for dispatch-level refusals (ToolAuthorization /
// ToolRegistry / MutationReview). User denials at the approval row are recorded from
// the settled events instead, so they are listed here only to skip double-recording.
const GATE_PREFIXES = [
  'Denied by rule',
  'Plan mode:',
  'Previously denied for this project:',
  'Ask mode requires approval',
  'Auto mode requires approval',
  'Approval required by rule',
  'Ask mode requires a host patch review'
]

const SETTLED_DENIAL_PREFIXES = ['User denied ', 'User chose Never allow', 'User rejected changes to ']

/**
 * A blocked entry for an engine refusal surfaced as an errored tool.result, or null
 * when the message is not a permission refusal (or is the echo of a settled approval).
 */
export function blockedFromToolResult(
  toolName: string,
  argumentsJson: string | undefined,
  content: string
): BlockedDraft | null {
  const text = content.trim()
  if (!text) return null
  if (SETTLED_DENIAL_PREFIXES.some((prefix) => text.startsWith(prefix))) return null
  if (!GATE_PREFIXES.some((prefix) => text.startsWith(prefix))) return null
  return {
    tool: toolName,
    subject: redactSecrets(subjectFromArguments(argumentsJson, toolName)),
    outcome: 'denied',
    reason: redactSecrets(text.length > 400 ? `${text.slice(0, 397)}…` : text)
  }
}

/** The user answered Deny or Never at an approval row. */
export function blockedFromApproval(
  request: { toolName: string; command?: string; detail?: string; reason?: string },
  decision: 'deny' | 'never'
): BlockedDraft {
  const subject = redactSecrets((request.command ?? request.detail ?? request.reason ?? request.toolName).trim().slice(0, 300))
  return {
    tool: request.toolName,
    subject,
    outcome: 'ask_denied',
    reason: redactSecrets(
      decision === 'never'
        ? `User chose Never allow for '${request.toolName}'`
        : `User denied '${request.toolName}': ${request.reason ?? 'approval declined'}`
    )
  }
}

/** The user rejected a pending patch in Ask mode. */
export function blockedFromPatch(path: string): BlockedDraft {
  return {
    tool: 'patch',
    subject: path.slice(0, 300),
    outcome: 'ask_denied',
    reason: `User rejected changes to ${path}. No files modified.`
  }
}

/** Build the stored entry for a draft. */
export function makeBlockedEntry(
  draft: BlockedDraft,
  context: { projectRoot: string; sessionId?: string; now?: number; id?: string }
): BlockedEntry {
  const random = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return {
    id: context.id ?? `b-${random}`,
    timestamp: new Date(context.now ?? Date.now()).toISOString(),
    tool: draft.tool,
    subject: draft.subject,
    outcome: draft.outcome,
    reason: draft.reason,
    projectRoot: context.projectRoot,
    ...(context.sessionId ? { sessionId: context.sessionId } : {})
  }
}
