import type { VibeBridge } from './api'

export type {
  EngineBridge,
  EngineCommandResultView,
  EngineCommandView,
  EngineExitInfo,
  EngineStartInputView,
  EngineStartResultView,
  ModelsProbeView,
  ProbedModelView,
  VibeBridge,
  WorkspaceBridge,
  WorkspaceProjectResultView,
  WorkspaceSnapshotView
} from './api'

declare global {
  interface Window {
    vibe: VibeBridge
  }
}

export {}
