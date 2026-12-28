// projects — main-only. VibeCode2's own workspace store (projects, sessions, per-project
// mode memory, settings) and the git worktree operations behind project isolation
// (PLAN Phase 6). Electron-free: IPC registration lives in src/main/workspace-ipc.ts.

export {
  DEFAULT_SETTINGS,
  PERMISSION_RULE_KINDS,
  WORKSPACE_MODES_PERMISSION,
  WORKSPACE_MODES_THINK,
  WORKSPACE_MODES_VERBOSE,
  type AppSettings,
  type BlockedEntry,
  type ConversationFile,
  type PermissionRule,
  type PermissionRuleKind,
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
  sanitizeBlockedEntry,
  sanitizeBlockedLog,
  sanitizeConversation,
  sanitizeExportPath,
  sanitizeIdPair,
  sanitizeIsolatePatch,
  sanitizeMergeMessage,
  sanitizeModes,
  sanitizeModesMap,
  sanitizeModesRaw,
  sanitizePermissionRule,
  sanitizePermissionRules,
  sanitizePermissionRulesMap,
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
