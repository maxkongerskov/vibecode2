// Pure edits over one project's engine settings (Phase 8). The settings sheet owns widgets
// everything that decides what gets written lives here, so the rules the gate asserts are the
// rules the UI uses. The sidecar re-validates every field it receives — these checks exist to
// tell the user before a request comes back `bad_request`, and they mirror the Swift checks
// (`EnginePreferences`) rather than replace them.
import type {
  BrowserSettings,
  ComputerUseAccess,
  ComputerUseSettings,
  EngineReport,
  EngineSettings,
  HookEventName,
  HookSpec,
  MCPServerSpec,
  MCPServerTransport,
  MemorySettings,
  NameValue
} from '@modules/protocol'
import {
  HOOK_EVENTS,
  MAX_BROWSER_HOSTS,
  MCP_TRANSPORTS,
  hookEventLabel,
  isLocalBrowserHost,
  normalizedBrowserHost
} from '@modules/protocol'
import type { WorkspaceEngineSettings } from './workspace-bridge'

/** The sidecar's own server-name rule: a safe MCP name, never a path or a flag. */
const SERVER_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/

export function isServerName(name: string): boolean {
  return SERVER_NAME.test(name)
}

/* ── Hooks ──────────────────────────────────────────────────────────────────── */

export interface HookDraft {
  name: string
  event: HookEventName
  command: string
  matcher: string
  /** Kept as text while the row is being edited; empty means the engine default. */
  timeoutSeconds: string
}

export const EMPTY_HOOK_DRAFT: HookDraft = {
  name: '',
  event: 'postToolUse',
  command: '',
  matcher: '',
  timeoutSeconds: ''
}

/** A message the user can act on, or null when the draft would be accepted by the sidecar. */
export function hookDraftError(draft: HookDraft): string | null {
  const name = draft.name.trim()
  if (name.length === 0) return 'Give the hook a name.'
  if (name.length > 64) return 'Keep the hook name under 64 characters.'
  if (draft.command.trim().length === 0)
    return 'A hook needs a command to run.'
  if (!HOOK_EVENTS.includes(draft.event))
    return `Unknown hook event: ${draft.event}`
  const timeout = draft.timeoutSeconds.trim()
  if (timeout.length > 0) {
    const seconds = Number(timeout)
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 300)
      return 'Timeout must be 1–300 seconds.'
  }
  return null
}

/** `Post-edit lint` → `post-edit-lint`, with `-2`, `-3` … on collision. */
export function hookId(name: string, existing: HookSpec[]): string {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'hook'
  if (!existing.some((hook) => hook.id === base)) return base
  let n = 2
  while (existing.some((hook) => hook.id === `${base}-${n}`)) n += 1
  return `${base}-${n}`
}

/** Assumes `hookDraftError` returned null. */
export function hookSpecFromDraft(draft: HookDraft, id: string): HookSpec {
  const timeout = draft.timeoutSeconds.trim()
  const spec: HookSpec = {
    id,
    name: draft.name.trim(),
    event: draft.event,
    command: draft.command.trim(),
    enabled: true
  }
  const matcher = draft.matcher.trim()
  if (matcher.length > 0) spec.matcher = matcher
  if (timeout.length > 0) spec.timeoutSeconds = Number(timeout)
  return spec
}

/** Replace by id, otherwise append — the sheet edits one row at a time. */
export function upsertHook(hooks: HookSpec[], hook: HookSpec): HookSpec[] {
  const index = hooks.findIndex((existing) => existing.id === hook.id)
  if (index < 0) return [...hooks, hook]
  const next = hooks.slice()
  next[index] = hook
  return next
}

export function removeHook(hooks: HookSpec[], id: string): HookSpec[] {
  return hooks.filter((hook) => hook.id !== id)
}

export function hookSummary(hook: HookSpec): string {
  const parts = [hookEventLabel(hook.event)]
  if (hook.matcher) parts.push(`match ${hook.matcher}`)
  if (hook.timeoutSeconds) parts.push(`${hook.timeoutSeconds}s`)
  return parts.join(' · ')
}

/* ── MCP servers ────────────────────────────────────────────────────────────── */

export interface McpDraft {
  id: string
  transport: MCPServerTransport
  command: string
  /** Space-separated; a token may be quoted to keep a space inside it. */
  args: string
  url: string
  /** `NAME=value` per line. */
  env: string
}

export const EMPTY_MCP_DRAFT: McpDraft = {
  id: '',
  transport: 'stdio',
  command: '',
  args: '',
  url: '',
  env: ''
}

export function mcpDraftError(draft: McpDraft): string | null {
  const id = draft.id.trim()
  if (id.length === 0)
    return 'Give the server a short name, e.g. `filesystem`.'
  if (!isServerName(id))
    return 'Names start with a letter or _ and use letters, digits, - and _.'
  if (draft.transport === 'stdio') {
    if (draft.command.trim().length === 0)
      return 'stdio needs the command to run.'
  } else if (!isHttpUrl(draft.url.trim())) {
    return 'Enter the server URL, starting with http:// or https://'
  }
  if (draft.transport === 'stdio' && draft.url.trim().length > 0)
    return 'stdio takes a command, not a URL.'
  return null
}

function isHttpUrl(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false
  try {
    return new URL(value).host.length > 0
  } catch {
    return false
  }
}

/** `--dir '/tmp/my dir'` → `['--dir', '/tmp/my dir']`. */
export function splitArgs(text: string): string[] {
  const out: string[] = []
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    const token = match[1] ?? match[2] ?? match[3] ?? ''
    if (token.length > 0) out.push(token)
  }
  return out
}

export function envToText(env: NameValue[] | undefined): string {
  return (env ?? []).map((entry) => `${entry.name}=${entry.value}`).join('\n')
}

export function envFromText(text: string): NameValue[] {
  const out: NameValue[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    out.push({
      name: trimmed.slice(0, eq).trim(),
      value: trimmed.slice(eq + 1).trim()
    })
  }
  return out
}

/** Assumes `mcpDraftError` returned null. */
export function mcpSpecFromDraft(draft: McpDraft): MCPServerSpec {
  const spec: MCPServerSpec = {
    id: draft.id.trim(),
    transport: draft.transport,
    enabled: true
  }
  if (draft.transport === 'stdio') {
    spec.command = draft.command.trim()
    const args = splitArgs(draft.args)
    if (args.length > 0) spec.args = args
  } else {
    spec.url = draft.url.trim()
  }
  const env = envFromText(draft.env)
  if (env.length > 0) spec.env = env
  return spec
}

export function upsertMcp(
  servers: MCPServerSpec[],
  server: MCPServerSpec
): MCPServerSpec[] {
  const index = servers.findIndex((existing) => existing.id === server.id)
  if (index < 0) return [...servers, server]
  const next = servers.slice()
  next[index] = server
  return next
}

export function removeMcp(
  servers: MCPServerSpec[],
  id: string
): MCPServerSpec[] {
  return servers.filter((server) => server.id !== id)
}

/** What a row shows under the server name: the command line, or the URL. */
export function mcpTarget(server: MCPServerSpec): string {
  if (server.transport === 'stdio')
    return [server.command ?? '', ...(server.args ?? [])].join(' ').trim()
  return server.url ?? ''
}

/* ── Setting edits (each returns a whole new value for the store) ───────────── */

/**
 * Tool and skill maps only carry a deliberate choice: a value equal to the engine's own default is
 * deleted instead of stored, so the store stays a list of what this desk actually changed. Pass the
 * *engine* default as `fallback` (`tool.recommended`, or `true` for skills) — never the currently
 * effective state, which after one edit reflects our own change and would keep it pinned forever.
 */
export function withTool(
  settings: WorkspaceEngineSettings,
  name: string,
  enabled: boolean,
  fallback: boolean
): WorkspaceEngineSettings {
  const tools = { ...settings.tools }
  if (enabled === fallback) delete tools[name]
  else tools[name] = enabled
  return { ...settings, tools }
}

/**
 * The desk's list *replaces* what the session holds, so a switch it drops needs one extra message.
 * A tool needs nothing (the sidecar's dictionary is replaced and the engine default returns), but a
 * skill this desk wrote off in the owner's own `SKILL.md` has to arrive once more as `enabled: true`,
 * or the key stays in the file with nothing left to explain it. A skill the owner disabled in the
 * file themselves was never in `previous`, so its key is never touched.
 */
export function withSkillRetractions(
  patch: EngineSettings,
  previous: Record<string, boolean>
): EngineSettings {
  const outgoing = patch.skills
  if (!outgoing) return patch
  const named = new Set(outgoing.map((toggle) => toggle.id.toLowerCase()))
  const retracted = Object.entries(previous)
    .filter(([, enabled]) => enabled === false)
    .map(([id]) => id)
    .filter((id) => !named.has(id.toLowerCase()))
    .map((id) => ({ id, enabled: true }))
  return retracted.length === 0 ? patch : { ...patch, skills: [...outgoing, ...retracted] }
}

export function withSkill(
  settings: WorkspaceEngineSettings,
  id: string,
  enabled: boolean,
  fallback: boolean
): WorkspaceEngineSettings {
  const skills = { ...settings.skills }
  if (enabled === fallback) delete skills[id]
  else skills[id] = enabled
  return { ...settings, skills }
}

/**
 * A skill switch describes a file the desk wrote. When the engine's catalog no longer lists that
 * skill as editable — the folder was deleted, or the entry names a bundled skill the desk cannot
 * touch — the switch would be sent with every later change and answered by nothing, so it is
 * dropped. Returns the same object when nothing is stale, which is how the shell knows not to write.
 */
export function pruneSkillSwitches(
  settings: WorkspaceEngineSettings,
  report: EngineReport
): WorkspaceEngineSettings {
  const stored = Object.keys(settings.skills)
  if (stored.length === 0) return settings
  const editable = new Set(
    report.skills.filter((skill) => skill.managed).map((skill) => skill.id.toLowerCase())
  )
  const skills = Object.fromEntries(
    Object.entries(settings.skills).filter(([id]) => editable.has(id.toLowerCase()))
  )
  return Object.keys(skills).length === stored.length ? settings : { ...settings, skills }
}

export function withHookEnabled(
  settings: WorkspaceEngineSettings,
  id: string,
  enabled: boolean
): WorkspaceEngineSettings {
  return {
    ...settings,
    hooks: settings.hooks.map((hook) =>
      hook.id === id ? { ...hook, enabled } : hook
    )
  }
}

export function withMcpEnabled(
  settings: WorkspaceEngineSettings,
  id: string,
  enabled: boolean
): WorkspaceEngineSettings {
  return {
    ...settings,
    mcp: settings.mcp.map((server) =>
      server.id === id ? { ...server, enabled } : server
    )
  }
}

export function withMemory(
  settings: WorkspaceEngineSettings,
  patch: Partial<MemorySettings>
): WorkspaceEngineSettings {
  return { ...settings, memory: { ...settings.memory, ...patch } }
}


/* ── Computer-use app policy (Codex-style) ──────────────────────────────────── */

export const MAX_COMPUTER_USE_APPS = 60

/** A trimmed app name or bundle id, or null when the rule input is unusable. */
export function computerUseAppName(raw: string): string | null {
  const trimmed = raw.trim().replace(/\s+/g, ' ')
  if (!trimmed || trimmed.length > 200) return null
  if ([...trimmed].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) return null
  return trimmed
}

export function computerUseAppError(raw: string, existing: string[] = []): string | null {
  const app = computerUseAppName(raw)
  if (!app) return 'Enter an app name or bundle id like Calculator or com.apple.calculator.'
  if (existing.some((entry) => entry.toLowerCase() === app.toLowerCase())) {
    return `${app} already has a rule. Remove it first to change its access.`
  }
  if (existing.length >= MAX_COMPUTER_USE_APPS) return `At most ${MAX_COMPUTER_USE_APPS} app rules per project.`
  return null
}

export function withComputerUse(
  settings: WorkspaceEngineSettings,
  patch: Partial<ComputerUseSettings>
): WorkspaceEngineSettings {
  return {
    ...settings,
    computerUse: {
      defaultAppAccess: patch.defaultAppAccess ?? settings.computerUse.defaultAppAccess,
      apps: patch.apps ? patch.apps.map((rule) => ({ ...rule })) : settings.computerUse.apps.map((rule) => ({ ...rule }))
    }
  }
}

export function withComputerUseApp(
  settings: WorkspaceEngineSettings,
  raw: string,
  access: ComputerUseAccess
): WorkspaceEngineSettings {
  const app = computerUseAppName(raw)
  if (!app || computerUseAppError(raw, settings.computerUse.apps.map((rule) => rule.app))) return settings
  return withComputerUse(settings, { apps: [...settings.computerUse.apps, { app, access }] })
}

export function withoutComputerUseApp(settings: WorkspaceEngineSettings, app: string): WorkspaceEngineSettings {
  const key = app.toLowerCase()
  return withComputerUse(settings, {
    apps: settings.computerUse.apps.filter((rule) => rule.app.toLowerCase() !== key)
  })
}

/* ── Browser allow-list (Phase 9) ───────────────────────────────────────────── */

/** A hostname as the allow-list stores it, or null. Mirrors the sidecar's validator. */
export function browserHostError(raw: string, existing: string[] = []): string | null {
  const host = normalizedBrowserHost(raw)
  if (!host) return 'Enter a hostname like example.org or docs.python.org (no scheme, path or port).'
  if (isLocalBrowserHost(host)) return 'Loopback and private addresses are blocked by the browser guard; use a public hostname.'
  if (existing.includes(host)) return `${host} is already on the allow-list.`
  if (existing.length >= MAX_BROWSER_HOSTS) return `At most ${MAX_BROWSER_HOSTS} hosts per project.`
  return null
}

export function withBrowser(
  settings: WorkspaceEngineSettings,
  patch: Partial<BrowserSettings>
): WorkspaceEngineSettings {
  return {
    ...settings,
    browser: {
      enabled: patch.enabled ?? settings.browser.enabled,
      allowedHosts: patch.allowedHosts ? [...patch.allowedHosts].sort() : [...settings.browser.allowedHosts]
    }
  }
}

/** Add one hostname (assumes `browserHostError` returned null). */
export function withBrowserHost(settings: WorkspaceEngineSettings, raw: string): WorkspaceEngineSettings {
  const host = normalizedBrowserHost(raw)
  if (!host) return settings
  const allowedHosts = [...new Set([...settings.browser.allowedHosts, host])].sort()
  return withBrowser(settings, { allowedHosts })
}

export function withoutBrowserHost(settings: WorkspaceEngineSettings, host: string): WorkspaceEngineSettings {
  return withBrowser(settings, { allowedHosts: settings.browser.allowedHosts.filter((entry) => entry !== host) })
}

/** True when two settings values would send the engine the same thing. */
export function engineSettingsEqual(
  a: WorkspaceEngineSettings,
  b: WorkspaceEngineSettings
): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** One-line count of what this project changes about the engine, for the sidebar and sheet. */
export function engineSettingsSummary(
  settings: WorkspaceEngineSettings
): string {
  const parts: string[] = []
  const hidden = Object.values(settings.tools).filter(
    (enabled) => !enabled
  ).length
  const shown = Object.values(settings.tools).filter(
    (enabled) => enabled
  ).length
  if (hidden > 0 || shown > 0)
    parts.push(
      `${hidden + shown} tool ${hidden + shown === 1 ? 'edit' : 'edits'}`
    )
  const hooks = settings.hooks.filter((hook) => hook.enabled).length
  if (hooks > 0 || settings.hooks.length > hooks)
    parts.push(`${hooks}/${settings.hooks.length} hooks on`)
  const skills = Object.values(settings.skills).filter(
    (enabled) => !enabled
  ).length
  if (skills > 0) parts.push(`${skills} skills off`)
  if (settings.mcp.length > 0)
    parts.push(
      `${settings.mcp.filter((server) => server.enabled).length}/${settings.mcp.length} MCP on`
    )
  if (settings.memory.enabled) parts.push('memory on')
  if (settings.memory.consolidate) parts.push('consolidation on')
  if (settings.browser.enabled) {
    const count = settings.browser.allowedHosts.length
    parts.push(`browsing on (${count} ${count === 1 ? 'host' : 'hosts'})`)
  }
  if (settings.computerUse.defaultAppAccess === 'deny' || settings.computerUse.apps.length > 0) {
    const count = settings.computerUse.apps.length
    parts.push(`computer apps ${settings.computerUse.defaultAppAccess === 'deny' ? 'listed' : 'all'} (${count} ${count === 1 ? 'rule' : 'rules'})`)
  }
  return parts.join(' · ')
}

/** Select choices, in protocol order — the sheet never hard-codes the vocabulary. */
export const HOOK_EVENT_CHOICES: HookEventName[] = HOOK_EVENTS
export const MCP_TRANSPORT_CHOICES: MCPServerTransport[] = MCP_TRANSPORTS
