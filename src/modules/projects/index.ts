// projects — main-only. VibeCode2's own workspace store (projects, sessions, per-project
// mode memory, settings) and the git worktree operations behind project isolation
// (PLAN Phase 6). Electron-free: IPC registration lives in src/main/workspace-ipc.ts.

export {
  DEFAULT_SETTINGS,
  WORKSPACE_MODES_PERMISSION,
  WORKSPACE_MODES_THINK,
  WORKSPACE_MODES_VERBOSE,
  type AppSettings,
  type ConversationFile,
  type ProjectRecord,
  type SessionRecord,
  type WorktreeActionResult,
  type WorktreeFileChange,
  type WorktreeRef,
  type WorktreeReview,
  type WorkspaceModes,
  type WorkspaceSnapshot
} from './types'
export { WorkspaceStore } from './store'
export { exportFileName, renderConversationMarkdown } from './export'
export {
  createWorktree,
  discardWorktree,
  inspectProject,
  isInside,
  mergeWorktree,
  reviewWorktree,
  worktreeBranch,
  worktreeDir,
  type CreateWorktreeInput,
  type CreateWorktreeResult,
  type ProjectInspection,
  type WorktreeHandle
} from './worktree'
export {
  sanitizeAbsolutePath,
  sanitizeBackend,
  sanitizeConversation,
  sanitizeExportPath,
  sanitizeIdPair,
  sanitizeIsolatePatch,
  sanitizeMergeMessage,
  sanitizeModes,
  sanitizeModesMap,
  sanitizeModesRaw,
  sanitizeProjectId,
  sanitizeProjectRecord,
  sanitizeProjectRoot,
  sanitizeSessionId,
  sanitizeSessionPut,
  sanitizeSessionRecord,
  sanitizeSettings,
  sanitizeTheme,
  sanitizeWorktreeRef
} from './validate'
