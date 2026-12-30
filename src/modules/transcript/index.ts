// transcript — renderer-only (protocol types + design-system primitives). Turns protocol
// EventMessage streams into the block model and renders them at the chosen verbosity.

import './transcript.css'
import './gallery.css'

export {
  answerQuestion,
  applyEvent,
  decideApproval,
  decidePatch,
  effectiveVerbosity,
  emptyTranscript,
  hydrateTranscript,
  isBlockHidden,
  replayEvents,
  turnCopyText,
  type ApprovalBlock,
  type AssistantBlock,
  type BlockBase,
  type BuildGuardBlock,
  type CompactionBlock,
  type DiffBlockModel,
  type ErrorBlock,
  type FooterBlock,
  type InfoBlock,
  type PatchBlock,
  type PlanBlock,
  type PlanStepStatus,
  type QuestionBlock,
  type ThinkingBlock,
  type ToolBlock,
  type ToolState,
  type TranscriptBlock,
  type TranscriptState,
  type UserBlock,
  type Verbosity,
  type ViewOptions
} from './blocks'
export { CodeBlock, DiffBlock, type CodeBlockProps, type DiffBlockProps } from './CodeBlock'
export { deriveAllTurnFileChanges, deriveFileChanges, deriveTurnFileChanges, type FileChangeSummary } from './file-changes'
export { buildChatView, visibleTranscriptBlocks, type ChatItem, type ChatTurn, type ChatView } from './chat-view'
export { STICK_THRESHOLD_PX, findTurnElement, isNearBottom, pinToBottom } from './chat-scroll'
export { summarizeToolRun, type ToolRunSummary } from './tool-summary'
export { formatClock, formatDuration, formatSeconds, formatTokens, friendlyApprovalPrompt, friendlyToolLabel, prettyArguments, summarizeToolArgs, tidyEngineText } from './format'
export { diffStats, highlight, parseUnifiedDiff, type DiffLine, type DiffLineKind, type Token, type TokenKind } from './highlight'
export { Markdown, parseInline, parseMarkdown, type Inline, type MarkdownProps, type MdBlock } from './markdown'
export { Gallery, type GalleryFixture, type GalleryProps } from './gallery'
export { parsePlanChecklist, PLAN_TOOLS, type ParsedPlan } from './plan'
export { Transcript, type PendingUserComment, type TranscriptActions, type TranscriptProps } from './views'
export { nextStreamedText, useSmoothText, type StreamStep } from './streamed-text'
