// Engine vocabulary on top of the generated wire types. `generated.ts` is codegen output, so
// the ordered lists and the words the settings surface shows live here, keyed by the generated
// enums: `satisfies Record<…>` makes a missing or renamed enum member a compile error rather
// than a silently missing row in Settings. Main and renderer both read this file.
import type { HookEventName, MCPServerTransport, SkillScope } from './generated'

export const HOOK_EVENT_LABELS = {
  sessionStart: 'Session start',
  userPromptSubmit: 'On your message',
  preToolUse: 'Before a tool',
  postToolUse: 'After a tool',
  stop: 'When the turn stops'
} as const satisfies Record<HookEventName, string>

export const HOOK_EVENTS = Object.keys(HOOK_EVENT_LABELS) as HookEventName[]

export const MCP_TRANSPORT_LABELS = {
  stdio: 'Command (stdio)',
  http: 'HTTP (streamable)',
  sse: 'SSE'
} as const satisfies Record<MCPServerTransport, string>

export const MCP_TRANSPORTS = Object.keys(
  MCP_TRANSPORT_LABELS
) as MCPServerTransport[]

export const SKILL_SCOPE_LABELS = {
  project: 'This project',
  user: 'This Mac',
  bundled: 'Engine built-in'
} as const satisfies Record<SkillScope, string>

export const SKILL_SCOPES = Object.keys(SKILL_SCOPE_LABELS) as SkillScope[]

/** `preToolUse` → `Before a tool`; unknown events fall through so a report never renders blank. */
export function hookEventLabel(event: string): string {
  return HOOK_EVENT_LABELS[event as HookEventName] ?? event
}

export function mcpTransportLabel(transport: string): string {
  return MCP_TRANSPORT_LABELS[transport as MCPServerTransport] ?? transport
}

export function skillScopeLabel(scope: string): string {
  return SKILL_SCOPE_LABELS[scope as SkillScope] ?? scope
}
