// The renderer's view of the engine IPC surface (`window.vibe.engine`). The session
// module never imports main or preload code; this is the structural contract it calls
// through, so tests can inject a fake bridge and the renderer can degrade when the
// preload is absent.
import type {
  ApprovalDecision,
  BackendConfig,
  EngineReport,
  EngineSettings,
  ExecutionMode,
  ModelSpec,
  PatchDecision,
  PermissionRule,
  ServerMessage,
  ThinkingEffort
} from '@modules/protocol'

export interface DeskProbedModel {
  id: string
  displayName?: string
  contextLength?: number
  parameterCountB?: number
  supportsTools?: boolean
}

export interface DeskProbe {
  ok: boolean
  baseURL: string
  models: DeskProbedModel[]
  latencyMs: number
  probedAt: number
  error?: string
}

export interface DeskStartInput {
  sessionId: string
  projectRoot: string
  backend: BackendConfig
  model: ModelSpec
  permission: ExecutionMode
  effort?: ThinkingEffort
  /** Permission rules for this project (permissions.json grammar). */
  rules?: PermissionRule[]
  /** Tools, hooks, skills, MCP and memory for this session. */
  engine?: EngineSettings
}

export interface DeskStartResult {
  ok: boolean
  sessionId?: string
  thinkingSupported?: boolean
  code?: string
  message?: string
}

export type DeskCommand =
  | { type: 'user.message'; text: string }
  | { type: 'mode.set'; permission?: ExecutionMode; effort?: ThinkingEffort }
  | { type: 'model.set'; model?: ModelSpec; backend?: BackendConfig }
  | { type: 'approval.decision'; requestId: string; decision: ApprovalDecision }
  | { type: 'question.answer'; requestId: string; answer: string }
  | { type: 'patch.decision'; requestId: string; decision: PatchDecision }
  | { type: 'permissions.set'; rules: PermissionRule[] }
  | { type: 'capabilities.inspect' }
  | { type: 'settings.update'; settings: EngineSettings }
  | { type: 'cancel' }
  | { type: 'close' }

export interface DeskCommandResult {
  ok: boolean
  code?: string
  message?: string
  turnId?: string
  /** Answered by capabilities.inspect and settings.update. */
  report?: EngineReport
}

export interface DeskExitInfo {
  code: number | null
  signal: string | null
  reason?: string
}

export interface DeskBridge {
  probe(baseURL: string): Promise<DeskProbe>
  start(input: DeskStartInput): Promise<DeskStartResult>
  command(command: DeskCommand): Promise<DeskCommandResult>
  onEvent(listener: (message: ServerMessage) => void): () => void
  onExit(listener: (info: DeskExitInfo) => void): () => void
}

/** The preload bridge, or null outside Electron (tests, plain browser). */
export function windowBridge(): DeskBridge | null {
  if (typeof window === 'undefined') return null
  const vibe = (window as Window & { vibe?: { engine?: DeskBridge } }).vibe
  const engine = vibe?.engine
  if (!engine || typeof engine.probe !== 'function') return null
  return engine
}
