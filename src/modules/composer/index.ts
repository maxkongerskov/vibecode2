// composer — renderer-only. The composer surface (DIRECTION §7): multiline input,
// Return send / Shift-Return newline, ⌘. stop, attachment/mention affordances, model menu
// with capability summaries, and the Think / Verbose / Focus / Permission mode chips.

import './composer.css'

export {
  BUILTIN_COMMANDS,
  expandCommandTemplate,
  findCommand,
  matchingCommands,
  parseSlashCommand,
  slashQuery,
  type ParsedSlashCommand,
  type SlashCommand,
  type SlashCommandSource
} from './commands'
export {
  applyMention,
  expandContextRefs,
  extractContextRefs,
  matchingFiles,
  mentionQuery,
  type ContextRefExpansion,
  type ContextRefMatch,
  type MentionQuery
} from './mentions'
export {
  Composer,
  composerModelDescription,
  contextLabel,
  modelDescription,
  shortWorktreeBranch,
  type ComposerAttachment,
  type ComposerModel,
  type ComposerModelProvider,
  type ComposerProps,
  type ComposerWorktree,
  type ConnectionView
} from './Composer'
export {
  ContextButton,
  ContextDonut,
  ContextPopover,
  ContextRing,
  type ContextButtonProps,
  type ContextPopoverProps,
  type ContextRingProps
} from './ContextButton'
export { PermissionsMenu, basicGroupState, setBasicGroup, type PermissionsMenuProps } from './PermissionsMenu'
export { PermissionMenu, type PermissionMenuProps } from './PermissionMenu'
export { JobsButton, type BackgroundJobView, type JobsButtonProps } from './JobsButton'
export { TerminalPanel, type TerminalPanelProps } from './TerminalPanel'
