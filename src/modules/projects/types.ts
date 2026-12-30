// Workspace record shapes shared by the main-side store, the git worktree operations
// and the IPC surface. Plain data only — the renderer mirrors these structurally in the
// preload contract (`src/preload/api.d.ts`) so preload never imports main code.
import { HOOK_EVENTS, MCP_TRANSPORTS as PROTOCOL_MCP_TRANSPORTS } from '@modules/protocol'
import type {
  BackendConfig,
  BrowserSettings as ProtocolBrowserSettings,
  ComputerUseSettings as ProtocolComputerUseSettings,
  HookEventName,
  HookSpec as ProtocolHookSpec,
  MCPServerSpec as ProtocolMCPServerSpec,
  MCPServerTransport,
  MemorySettings as ProtocolMemorySettings,
  PermissionRule as ProtocolPermissionRule,
  ProviderCompatibility,
  RuleKind,
  UserAttachment
  } from '@modules/protocol'

export const WORKSPACE_MODES_THINK = ['off', 'low', 'medium', 'high', 'max'] as const
export const WORKSPACE_MODES_VERBOSE = ['quiet', 'standard', 'verbose'] as const
export const WORKSPACE_MODES_PERMISSION = ['plan', 'build', 'edit', 'yolo', 'ask', 'approve', 'auto', 'full'] as const

/** The composer's four modes as the store keeps them (structural copy of ModesState). */
export interface WorkspaceModes {
  think: (typeof WORKSPACE_MODES_THINK)[number]
  verbose: (typeof WORKSPACE_MODES_VERBOSE)[number]
  focus: boolean
  permission: (typeof WORKSPACE_MODES_PERMISSION)[number]
}

/** A folder the user bound to the workspace (PLAN Phase 6 — Projects). */
export interface ProjectRecord {
  id: string
  name: string
  /** The bound folder, absolute. */
  root: string
  /** Git top-level for `root`, when the folder is inside a work tree. */
  gitRoot: string | null
  /** Branch checked out at bind time (refreshed by the renderer on demand). */
  branch: string | null
  /** New chats in this project start in their own worktree (default for git projects). */
  isolateByDefault: boolean
  createdAt: number
  lastOpenedAt: number
}

export interface WorktreeRef {
  /** Checkout folder under the store's worktrees directory. */
  path: string
  /** Branch created for this session (`vibecode2/…`). */
  branch: string
  /** Branch/commit the worktree branched from. */
  base: string
  createdAt: number
}

export interface QueuedMessage {
  id: string
  text: string
  createdAt: number
  displayText?: string
  images?: string[]
  attachments?: UserAttachment[]
}

export interface SessionRecord {
  id: string
  title: string
  projectId: string
  /** Bound project folder — the per-project mode memory key. */
  projectRoot: string
  /** Where the sidecar runs: the worktree path when isolated, else projectRoot. */
  workdir: string
  worktree: WorktreeRef | null
  backend: BackendConfig
  modelId: string | null
  modes: WorkspaceModes
  createdAt: number
  updatedAt: number
  /** Last message snippet for the sidebar recents row. */
  preview: string
  turns: number
  /** Pinned chats sort to the top of the sidebar. */
  pinned?: boolean
  /** Durable follow-up queue (newest last); survives reload/restart. */
  queued?: QueuedMessage[]
}

export const FONT_SCALES = ['small', 'default', 'large'] as const
export type FontScale = (typeof FONT_SCALES)[number]

export interface AppSettings {
  /** Default local backend for new chats (the Sidebar → Models choice). */
  backend: BackendConfig
  theme: 'system' | 'light' | 'dark'
  /** Transcript and UI text size (Phase 8); scales the three text tokens. */
  fontScale: FontScale
  /** Context window the user vouches for, per model id — the HUD never guesses one. */
  modelContext: Record<string, number>
  /** User compatibility overrides per model id; absent means auto-detected defaults. */
  modelCompatibility?: Record<string, ProviderCompatibility>
  /** Seatbelt sandbox for the engine sidecar (default on). */
  sandbox: boolean
  /** Opt-in to remote/cloud model providers; local servers only by default. */
  allowCloudProviders: boolean
  /** Assistant (default, non-technical surface) or developer (advanced controls visible). */
  experience?: 'assistant' | 'developer'
}

export interface ConversationFile {
  version: 1
  id: string
  savedAt: number
  /** Transcript blocks exactly as the renderer folded them (validated structurally). */
  blocks: unknown[]
  /** Exact AgentCore ChatMessage JSON after the last turn (Phase 6 resume). */
  engineMessages?: string
}

/** AgentCore permissions.json v1 rule kind (Phase 7 — rule editor). */
export const PERMISSION_RULE_KINDS = ['deny', 'ask', 'allow'] as const
export type PermissionRuleKind = RuleKind

/**
 * One AgentCore permission rule, stored per bound project root and sent to the sidecar,
 * which materialises it into `<workdir>/.vibecoder/permissions.json` for the engine's
 * `PermissionRules.load` (the engine's own grammar: tool, ruleContent prefix/host glob,
 * commandContains substring; `commandPrefix`/`host`/`domain` accepted as aliases).
 */
export type PermissionRule = ProtocolPermissionRule

/** Recently-blocked log entry: mirrors AgentCore's BlockedActionLog vocabulary. */
export interface BlockedEntry {
  id: string
  timestamp: string
  tool: string
  subject: string
  /** `denied` — refused at dispatch (rule/plan/ask gate); `ask_denied` — the user said no. */
  outcome: 'denied' | 'ask_denied'
  reason: string
  projectRoot: string
  sessionId?: string
}

/**
 * One page visit the sidecar's browser made (or refused), as the desk logs it per bound project.
 * Mirrors the `browser.visit` event with the project and chat it happened in.
 */
export interface BrowserVisitEntry {
  id: string
  timestamp: string
  /** Bound project folder — the key of the per-project browse log file. */
  projectRoot: string
  sessionId?: string
  url: string
  host: string
  title: string
  /** False for a refused navigation (host off the allow-list) or a load that failed. */
  ok: boolean
  detail?: string
}

/* ── Engine settings per project (Phase 8) ─────────────────────────────────────── */

/** A hook VibeCode2 wrote; the sidecar materialises these into its own hooks file. */
export type EngineHookSpec = ProtocolHookSpec
export type EngineMcpServer = ProtocolMCPServerSpec
export type EngineMemorySettings = ProtocolMemorySettings
/** Phase 9 browsing policy: off by default, and a host must be listed to load at all. */
export type EngineBrowserSettings = ProtocolBrowserSettings
/** Computer-use app access policy: default plus per-app allow/deny overrides. */
export type EngineComputerUseSettings = ProtocolComputerUseSettings

/** Ordered vocabularies, taken from the protocol enums so store and desk cannot drift apart. */
export const ENGINE_HOOK_EVENTS = HOOK_EVENTS
export type EngineHookEvent = HookEventName
export const MCP_TRANSPORTS = PROTOCOL_MCP_TRANSPORTS
export type EngineMcpTransport = MCPServerTransport

/**
 * What one project's sessions run with, in the shape the settings surface edits.
 * Maps rather than wire arrays — the store keeps state, not protocol patches.
 */
export interface ProjectEngineSettings {
  tools: Record<string, boolean>
  hooks: EngineHookSpec[]
  skills: Record<string, boolean>
  mcp: EngineMcpServer[]
  memory: EngineMemorySettings
  browser: EngineBrowserSettings
  computerUse: EngineComputerUseSettings
}

/**
 * VibeCode2's defaults, not AgentCore's. The engine's own default enables its memory store
 * and consolidation, which would write this desk's turns into VibeCoder's memory folder;
 * both stay off until the user asks. The project's own MEMORY.md is the project's file.
 */
export const DEFAULT_ENGINE_MEMORY: EngineMemorySettings = {
  enabled: false,
  injectProjectMemory: true,
  consolidate: false
}

/** Browsing is off for every project until its settings switch it on (Phase 9). */
export const DEFAULT_ENGINE_BROWSER: EngineBrowserSettings = { enabled: false, allowedHosts: [] }

/** Computer use is allow-by-default when the user opts into the CUA MCP server. */
export const DEFAULT_ENGINE_COMPUTER_USE: EngineComputerUseSettings = { defaultAppAccess: 'allow', apps: [] }

export function defaultEngineSettings(): ProjectEngineSettings {
  return {
    tools: {},
    hooks: [],
    skills: {},
    mcp: [],
    memory: { ...DEFAULT_ENGINE_MEMORY },
    browser: { ...DEFAULT_ENGINE_BROWSER, allowedHosts: [] },
    computerUse: { ...DEFAULT_ENGINE_COMPUTER_USE, apps: [] }
  }
}

/** True when a project asks for nothing beyond the defaults — then the store keeps no entry. */
export function isDefaultEngineSettings(settings: ProjectEngineSettings): boolean {
  return (
    Object.keys(settings.tools).length === 0 &&
    Object.keys(settings.skills).length === 0 &&
    settings.hooks.length === 0 &&
    settings.mcp.length === 0 &&
    settings.memory.enabled === DEFAULT_ENGINE_MEMORY.enabled &&
    settings.memory.injectProjectMemory === DEFAULT_ENGINE_MEMORY.injectProjectMemory &&
    settings.memory.consolidate === DEFAULT_ENGINE_MEMORY.consolidate &&
    settings.browser.enabled === DEFAULT_ENGINE_BROWSER.enabled &&
    settings.browser.allowedHosts.length === 0 &&
    settings.computerUse.defaultAppAccess === DEFAULT_ENGINE_COMPUTER_USE.defaultAppAccess &&
    settings.computerUse.apps.length === 0
  )
}

export interface WorkspaceSnapshot {
  ok: boolean
  storePath: string
  projects: ProjectRecord[]
  sessions: SessionRecord[]
  /** Per-project modes, raw serialized strings keyed by project root. */
  modes: Record<string, string>
  settings: AppSettings
  /** Per-project permission rules keyed by bound project root (Phase 7). */
  permissionRules: Record<string, PermissionRule[]>
  /** Newest-first recently-blocked log, capped in the store (Phase 7). */
  blocked: BlockedEntry[]
  /** Per-project engine settings — tools, hooks, skills, MCP, memory, browser (Phase 8–9). */
  engineSettings: Record<string, ProjectEngineSettings>
  /** Per-project browse log, newest first, keyed by bound project root (Phase 9). */
  browse: Record<string, BrowserVisitEntry[]>
  /** Where each bound project's browse log lives, keyed by bound project root. */
  browseLogPath: Record<string, string>
}

export interface WorktreeFileChange {
  path: string
  status: string
  additions: number
  deletions: number
}

export interface WorktreeReview {
  ok: boolean
  error?: string
  branch?: string
  base?: string
  head?: string
  files: WorktreeFileChange[]
  additions: number
  deletions: number
  diff: string
  truncated?: boolean
}

export interface WorktreeActionResult {
  ok: boolean
  error?: string
  detail?: string
}

export const DEFAULT_SETTINGS: AppSettings = {
  backend: { kind: 'ollama' },
  theme: 'system',
  fontScale: 'default',
  modelContext: {},
  sandbox: true,
  allowCloudProviders: false
}
