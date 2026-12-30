// The renderer's view of the engine IPC surface (`window.vibe.engine`). The session
// module never imports main or preload code; this is the structural contract it calls
// through, so tests can inject a fake bridge and the renderer can degrade when the
// preload is absent.
import type {
  ApprovalDecision,
  BackendConfig,
  BackendKind,
  EngineReport,
  CheckpointInfo,
  EngineSettings,
  ExecutionMode,
  ModelSpec,
  PatchDecision,
  PermissionRule,
  ProviderCompatibility,
  ServerMessage,
  ThinkingEffort,
  UserAttachment
} from '@modules/protocol'

export interface DeskModelProfile {
  family?: string
  contextLength?: number
  maxInputTokens?: number
  maxOutputTokens?: number
  parameterCountB?: number
  supportsTools?: boolean
  supportsThinking?: boolean
  supportsVision?: boolean
  reasoning?: {
    toggle: boolean
    levels: string[]
    defaultLevel: string
    minBudgetTokens?: number
    maxBudgetTokens?: number
  }
  sampling?: { temperature?: number; topP?: number }
  promptStrategy?: string
  quantizationNotes?: string
  compatibility?: ProviderCompatibility
  source?: string
  catalogVersion?: string
}

export interface DeskProbedModel {
  id: string
  displayName?: string
  contextLength?: number
  contextFromCatalog?: boolean
  parameterCountB?: number
  supportsTools?: boolean
  supportsThinking?: boolean
  supportsVision?: boolean
  family?: string
  quantization?: string
  runtime?: string
  /** Provider-reported loaded/resident state when available. */
  loaded?: boolean
  profile?: DeskModelProfile
}

export interface DeskProbe {
  ok: boolean
  baseURL: string
  models: DeskProbedModel[]
  latencyMs: number
  probedAt: number
  error?: string
  stale?: boolean
  cachedAt?: number
}

export interface DeskStartInput {
  sessionId: string
  projectRoot: string
  backend: BackendConfig
  model: ModelSpec
  permission: ExecutionMode
  /** Per-session sandbox override; undefined uses the workspace setting. */
  sandbox?: boolean
  effort?: ThinkingEffort
  /** Permission rules for this project (permissions.json grammar). */
  rules?: PermissionRule[]
  /** Tools, hooks, skills, MCP and memory for this session. */
  engine?: EngineSettings
  /** Exact AgentCore ChatMessage JSON restored from the previous launch (Phase 6 resume). */
  history?: string
  /** Main checkout this session branched from when isolated in a worktree. */
  mainCheckout?: string | null
  /** Chat key main uses to keep independent sidecars apart. */
  chatKey?: string
}

export interface DeskStartResult {
  ok: boolean
  sessionId?: string
  thinkingSupported?: boolean
  resumableTurnId?: string
  code?: string
  message?: string
}

export type DeskCommand = (
  | { type: 'user.message'; text: string; displayText?: string; images?: string[]; attachments?: UserAttachment[] }
  | { type: 'user.steer'; text: string }
  | { type: 'turn.resume'; turnId: string }
  | { type: 'mode.set'; permission?: ExecutionMode; effort?: ThinkingEffort }
  | { type: 'model.set'; model?: ModelSpec; backend?: BackendConfig }
  | { type: 'approval.decision'; requestId: string; decision: ApprovalDecision }
  | { type: 'question.answer'; requestId: string; answer: string }
  | { type: 'patch.decision'; requestId: string; decision: PatchDecision }
  | { type: 'permissions.set'; rules: PermissionRule[] }
  | { type: 'capabilities.inspect' }
  | { type: 'settings.update'; settings: EngineSettings }
  | { type: 'context.compact'; focus?: string }
  | { type: 'checkpoint.list' }
  | { type: 'checkpoint.restore'; turnId?: string; rewind?: boolean }
  | { type: 'jobs.list' }
  | { type: 'jobs.kill'; taskId: string }
  | { type: 'cancel' }
  | { type: 'close' }
) & { chatKey?: string }

export interface DeskCommandResult {
  ok: boolean
  code?: string
  message?: string
  turnId?: string
  /** Answered by capabilities.inspect and settings.update. */
  report?: EngineReport
  jobs?: Array<{ id: string; kind: string; status: string; command: string; outputPreview: string; exitCode?: number; startedAt: string; finishedAt?: string; output?: string }>
  checkpoints?: CheckpointInfo[]
}

export interface DeskExitInfo {
  code: number | null
  signal: string | null
  reason?: string
}

export interface DeskBridge {
  /** Production preload routes per-chat chatKey; a minimal test fake may omit it. */
  readonly chatKeyRouting?: boolean
  /**
   * `kind` is a hint, not a credential: main looks the stored API key up by backend kind and
   * attaches it itself. The renderer never sees or sends a key.
   */
  probe(baseURL: string, kind?: BackendKind): Promise<DeskProbe>
  /** Optional so a test bridge can omit them; main always answers. Presence of a key, never its value. */
  keyKinds?(): Promise<BackendKind[]>
  /** Hand a key down to main, or null to forget it. Nothing returns the stored value. */
  setKey?(kind: BackendKind, key: string | null): Promise<boolean>
  start(input: DeskStartInput): Promise<DeskStartResult>
  command(command: DeskCommand): Promise<DeskCommandResult>
  onEvent(listener: (message: ServerMessage, chatKey?: string) => void): () => void
  onExit(listener: (info: DeskExitInfo, chatKey?: string) => void): () => void
}

/** The preload bridge, or null outside Electron (tests, plain browser). */
export function windowBridge(): DeskBridge | null {
  if (typeof window === 'undefined') return null
  const vibe = (window as Window & { vibe?: { engine?: DeskBridge } }).vibe
  const engine = vibe?.engine
  if (!engine || typeof engine.probe !== 'function') return null
  return engine
}
