// Essential chat render model: turns → ordered render items. Pure and deterministic so
// the view layer only renders decisions instead of rediscovering grouping, file cards,
// hidden thinking and footer metadata on every paint.
import {
  effectiveVerbosity,
  isBlockHidden,
  turnCopyText,
  type AssistantBlock,
  type ToolBlock,
  type TranscriptBlock,
  type TranscriptState,
  type Verbosity,
  type ViewOptions
} from './blocks'
import { deriveAllTurnFileChanges, type FileChangeSummary } from './file-changes'

export type ChatItem =
  | { kind: 'block'; key: string; block: TranscriptBlock }
  | { kind: 'tool-run'; key: string; tools: ToolBlock[]; members: TranscriptBlock[] }
  | { kind: 'computer-run'; key: string; tools: ToolBlock[] }

export interface ChatTurn {
  id: string
  key: string
  /** Body items in render order (tool runs, prose, cards, etc.). */
  items: ChatItem[]
  /** File-change cards shown below the turn's prose. */
  fileChanges: FileChangeSummary[]
  /** Completion footer(s); rendered last and hidden until hover in Standard. */
  footers: TranscriptBlock[]
  copyText?: string
  answerTimestamp?: string
}

export interface ChatView {
  verbosity: Verbosity
  turns: ChatTurn[]
}

function isComputerTool(block: TranscriptBlock): boolean {
  return block.kind === 'tool' && block.name.startsWith('cua_driver__')
}

interface RawEntry {
  turnId: string
  key: string
  item: ChatItem
  footer?: boolean
}

/** Visible blocks in render order (the view policy never deletes model data). */
export function visibleTranscriptBlocks(state: TranscriptState, view: ViewOptions): TranscriptBlock[] {
  return state.blocks.filter(
    (block) => !isBlockHidden(block, view) && !(block.kind === 'footer' && block.reason === 'cancelled')
  )
}

/**
 * Group the linear block stream into turns and derived items:
 * - consecutive computer tools fold into one computer run;
 * - in Standard, consecutive tool calls (even across hidden thinking blocks) fold into
 *   one work run whose rows stay in the DOM for disclosure/tests;
 * - per-turn file-change cards come from settled mutation results once per scan;
 * - footer metadata (copy text, answer timestamp) is computed here, not in JSX.
 */
export function buildChatView(state: TranscriptState, view: ViewOptions): ChatView {
  const verbosity = effectiveVerbosity(view)
  const visible = visibleTranscriptBlocks(state, view)
  const fileChangesByTurn =
    verbosity === 'quiet' ? new Map<string, FileChangeSummary[]>() : deriveAllTurnFileChanges(state.blocks)

  const entries: RawEntry[] = []
  for (let index = 0; index < visible.length; index += 1) {
    const block = visible[index]!
    const turnId = block.turnId
    if (isComputerTool(block)) {
      const tools: ToolBlock[] = [block as ToolBlock]
      while (index + 1 < visible.length) {
        const next = visible[index + 1]!
        if (next.turnId !== turnId || !isComputerTool(next)) break
        index += 1
        tools.push(next as ToolBlock)
      }
      entries.push({
        turnId,
        key: `computer-${tools[0]!.id}`,
        item: { kind: 'computer-run', key: `computer-${tools[0]!.id}`, tools }
      })
      continue
    }
    if (verbosity === 'standard' && block.kind === 'tool') {
      const tools: ToolBlock[] = [block]
      const members: TranscriptBlock[] = [block]
      let cursor = index + 1
      while (cursor < visible.length) {
        const next = visible[cursor]!
        if (next.turnId !== turnId) break
        if (next.kind === 'tool' && !isComputerTool(next)) {
          tools.push(next)
          members.push(next)
          cursor += 1
          continue
        }
        if (next.kind === 'thinking') {
          let look = cursor
          while (look < visible.length && visible[look]!.turnId === turnId && visible[look]!.kind === 'thinking') {
            look += 1
          }
          const follower = visible[look]
          if (follower && follower.turnId === turnId && follower.kind === 'tool' && !isComputerTool(follower)) {
            for (let member = cursor; member < look; member += 1) members.push(visible[member]!)
            tools.push(follower)
            members.push(follower)
            cursor = look + 1
            continue
          }
        }
        break
      }
      index = cursor - 1
      entries.push({
        turnId,
        key: `tools-${tools[0]!.id}`,
        item: { kind: 'tool-run', key: `tools-${tools[0]!.id}`, tools, members }
      })
      continue
    }
    entries.push({
      turnId,
      key: block.id,
      item: { kind: 'block', key: block.id, block },
      footer: block.kind === 'footer'
    })
  }

  const turns: ChatTurn[] = []
  for (let index = 0; index < entries.length; index += 1) {
    const turnId = entries[index]!.turnId
    const start = index
    const group: RawEntry[] = [entries[index]!]
    while (index + 1 < entries.length && entries[index + 1]!.turnId === turnId) {
      index += 1
      group.push(entries[index]!)
    }
    const assistant = state.blocks.find(
      (block): block is AssistantBlock =>
        block.kind === 'assistant' && block.turnId === turnId && typeof block.timestamp === 'string'
    )
    // One work summary per turn: fold all standard tool runs (even when a quiet
    // notice/thinking block sat between them) into the first run, like Claude Desktop.
    const body: ChatItem[] = []
    let toolRunIndex = -1
    for (const entry of group) {
      if (entry.footer) continue
      const item = entry.item
      if (item.kind !== 'tool-run') {
        body.push(item)
        continue
      }
      if (toolRunIndex < 0) {
        toolRunIndex = body.length
        body.push(item)
        continue
      }
      const existing = body[toolRunIndex] as Extract<ChatItem, { kind: 'tool-run' }>
      body[toolRunIndex] = {
        ...existing,
        tools: [...existing.tools, ...item.tools],
        members: [...existing.members, ...item.members]
      }
    }
    turns.push({
      id: turnId,
      key: `turn-${turnId}-${start}`,
      items: body,
      fileChanges: fileChangesByTurn.get(turnId) ?? [],
      footers: group.filter((entry) => entry.footer).map((entry) => entry.item.kind === 'block' ? entry.item.block : null).filter((block): block is TranscriptBlock => block !== null),
      copyText: turnCopyText(state.blocks, turnId) || undefined,
      answerTimestamp: assistant?.timestamp
    })
  }
  return { verbosity, turns }
}
