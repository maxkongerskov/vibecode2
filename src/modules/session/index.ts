// session — renderer-only. The live session store (DeskController) and the gate desk
// view: one controller owns the state snapshot the desk renders (DIRECTION §7).

import './session.css'

export {
  DeskController,
  activeModel,
  capabilityOf,
  enrichModels,
  initialDeskState,
  modelLabel,
  modelSpec,
  type DeskConnectInput,
  type DeskConnection,
  type DeskControllerOptions,
  type DeskModel,
  type DeskSendResult,
  type DeskState,
  type DeskStatus
} from './controller'
export {
  BACKEND_CHOICES,
  CUSTOM_BASE_URL_DEFAULT,
  backendBaseURL,
  backendChoice,
  backendLabel,
  defaultBaseURL,
  parseDeskQuery,
  type BackendChoice,
  type DeskRouteConfig
} from './defaults'
export {
  windowBridge,
  type DeskBridge,
  type DeskCommand,
  type DeskCommandResult,
  type DeskExitInfo,
  type DeskProbe,
  type DeskProbedModel,
  type DeskStartInput,
  type DeskStartResult
} from './bridge'
export { DeskView, type DeskRestore, type DeskViewProps, type DeskWorktreeView } from './DeskView'
export {
  WorkspaceController,
  applyTheme,
  backendChoiceLabel,
  backendForKind,
  createWorkspaceModeStorage,
  filterProjects,
  filterSessions,
  previewFromBlocks,
  relativeTimeLabel,
  sameBackend,
  sessionTitleFor,
  sortSessions,
  type AddProjectResult,
  type NewSessionInput,
  type NewSessionResult,
  type SendToDeskNote,
  type ThemeChoice,
  type WorkspaceControllerOptions,
  type WorkspaceState
} from './workspace'
export {
  windowWorkspace,
  type WorkspaceActionResult,
  type WorkspaceBridge,
  type WorkspaceConversation,
  type WorkspaceExportResult,
  type WorkspaceFileChange,
  type WorkspaceProject,
  type WorkspaceProjectResult,
  type WorkspaceReview,
  type WorkspaceSession,
  type WorkspaceSettings,
  type WorkspaceSnapshot,
  type WorkspaceWorktree,
  type WorkspaceWorktreeResult
} from './workspace-bridge'
