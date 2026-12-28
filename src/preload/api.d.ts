// The bridge contract between preload and renderer (`window.vibe`). Types only, so a
// `.d.ts` is visible to the renderer's tsconfig and the preload build erases it.
// Kept independent of the main-only engine-bridge module: preload never imports main
// code, only the shared protocol types.
import type {
  ApprovalDecision,
  BackendConfig,
  ExecutionMode,
  ModelSpec,
  ServerMessage,
  ThinkingEffort
} from '@modules/protocol'

export interface EngineStartInputView {
  sessionId: string
  projectRoot: string
  backend: BackendConfig
  model: ModelSpec
  permission: ExecutionMode
  effort?: ThinkingEffort
}

export interface EngineStartResultView {
  ok: boolean
  sessionId?: string
  thinkingSupported?: boolean
  code?: string
  message?: string
}

export type EngineCommandView =
  | { type: 'user.message'; text: string }
  | { type: 'mode.set'; permission?: ExecutionMode; effort?: ThinkingEffort }
  | { type: 'model.set'; model?: ModelSpec; backend?: BackendConfig }
  | { type: 'approval.decision'; requestId: string; decision: ApprovalDecision }
  | { type: 'question.answer'; requestId: string; answer: string }
  | { type: 'cancel' }
  | { type: 'close' }

export interface EngineCommandResultView {
  ok: boolean
  code?: string
  message?: string
  turnId?: string
}

export interface ProbedModelView {
  id: string
  displayName?: string
  contextLength?: number
  parameterCountB?: number
  supportsTools?: boolean
}

export interface ModelsProbeView {
  ok: boolean
  baseURL: string
  models: ProbedModelView[]
  latencyMs: number
  probedAt: number
  error?: string
}

export interface EngineExitInfo {
  code: number | null
  signal: string | null
  reason?: string
}

/** The main-process engine, reached only through IPC channels registered in main. */
export interface EngineBridge {
  probe(baseURL: string): Promise<ModelsProbeView>
  start(input: EngineStartInputView): Promise<EngineStartResultView>
  command(command: EngineCommandView): Promise<EngineCommandResultView>
  /** Subscribe to protocol events in arrival order; returns an unsubscribe function. */
  onEvent(listener: (message: ServerMessage) => void): () => void
  /** Subscribe to unexpected sidecar exits; returns an unsubscribe function. */
  onExit(listener: (info: EngineExitInfo) => void): () => void
}

export interface VibeBridge {
  readonly platform: string
  readonly engine: EngineBridge
}
