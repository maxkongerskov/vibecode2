// Context inspector model — the latest reported prompt over the model window, plus a
// category breakdown estimated from the exact engine ChatMessage history. Never invents
// a window or a usage figure: unknown stays unknown. When the server reported a prompt
// total, the history estimate is anchored to it (or scaled down if it overcounted) and
// the remainder is shown as the system prompt + tool schemas the engine adds.
import type { InstrumentState } from './instrument'

export type ContextCategoryId = 'system' | 'user' | 'assistant' | 'reasoning' | 'tools' | 'tool_calls'

export interface ContextCategory {
  id: ContextCategoryId
  label: string
  tokens: number
  /** Short secondary line (e.g. "12 messages"). */
  detail?: string
}

export interface ContextView {
  /** Latest prompt tokens reported by the server (or the history estimate when none yet). */
  usedTokens: number
  windowTokens: number | null
  /** 0…1+ fraction of the window; null when the window is unknown. */
  fraction: number | null
  /** Rounded percent of the window; null when the window is unknown. */
  percent: number | null
  categories: ContextCategory[]
  freeTokens: number | null
  /** True when `usedTokens` came from the chars ÷ 4 history estimate. */
  estimated: boolean
  /** Messages the model currently sees (post-compaction boundary). */
  messageCount: number
  lastCompactedAtMs: number | null
}

/** The only instrument fields the context inspector reads. */
export type ContextSource = Pick<InstrumentState, 'lastPromptTokens' | 'contextLength' | 'lastCompactedAtMs'>

/** Rough token estimate (ceil(chars ÷ 4)), matching AgentCore's TokenEstimator. */
export function estimateTokens(text: string | null | undefined): number {
  if (!text) return 0
  return Math.ceil(text.length / 4)
}

interface RawChatMessage {
  role?: unknown
  content?: unknown
  reasoningContent?: unknown
  toolCalls?: unknown
}

function parseHistory(engineHistory: string | null | undefined): RawChatMessage[] {
  if (!engineHistory) return []
  try {
    const parsed = JSON.parse(engineHistory) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((entry): entry is RawChatMessage => typeof entry === 'object' && entry !== null)
  } catch {
    return []
  }
}

/**
 * The messages the model actually sees. Manual compaction keeps the full UI transcript
 * in `conversation.messages` and marks the active suffix with a `[Compacted: …]` system
 * boundary; count only from the latest boundary onward.
 */
function activeHistoryMessages(engineHistory: string | null | undefined): RawChatMessage[] {
  const messages = parseHistory(engineHistory)
  let start = 0
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]!
    if (
      message.role === 'system' &&
      typeof message.content === 'string' &&
      message.content.startsWith('[Compacted:')
    ) {
      start = index
    }
  }
  return start === 0 ? messages : messages.slice(start)
}

/** How many messages the model currently sees (drives whether "Compact now" can do work). */
export function contextMessageCount(engineHistory: string | null | undefined): number {
  return activeHistoryMessages(engineHistory).length
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/** Category totals estimated from the exact AgentCore ChatMessage history JSON. */
export function contextCategories(engineHistory: string | null | undefined): ContextCategory[] {
  const messages = activeHistoryMessages(engineHistory)
  if (messages.length === 0) return []
  let system = 0
  let user = 0
  let assistant = 0
  let reasoning = 0
  let tools = 0
  let toolCallArgs = 0
  let userCount = 0
  let assistantCount = 0
  let toolCount = 0
  let toolCallCount = 0

  for (const message of messages) {
    const role = typeof message.role === 'string' ? message.role : ''
    const content = typeof message.content === 'string' ? message.content : ''
    if (role === 'system') {
      system += estimateTokens(content)
    } else if (role === 'user') {
      user += estimateTokens(content)
      userCount += 1
    } else if (role === 'assistant') {
      assistant += estimateTokens(content)
      if (typeof message.reasoningContent === 'string') reasoning += estimateTokens(message.reasoningContent)
      const calls = Array.isArray(message.toolCalls) ? message.toolCalls : []
      for (const call of calls) {
        if (typeof call !== 'object' || call === null) continue
        const entry = call as { name?: unknown; arguments?: unknown }
        toolCallArgs +=
          estimateTokens(typeof entry.name === 'string' ? entry.name : '') +
          estimateTokens(typeof entry.arguments === 'string' ? entry.arguments : '')
        toolCallCount += 1
      }
      assistantCount += 1
    } else if (role === 'tool') {
      tools += estimateTokens(content)
      toolCount += 1
    }
  }

  return [
    { id: 'user' as const, label: 'Your messages', tokens: user, ...(userCount > 0 ? { detail: plural(userCount, 'message', 'messages') } : {}) },
    {
      id: 'assistant' as const,
      label: 'Assistant replies',
      tokens: assistant,
      ...(assistantCount > 0 ? { detail: plural(assistantCount, 'message', 'messages') } : {})
    },
    {
      id: 'reasoning' as const,
      label: 'Thinking / reasoning',
      tokens: reasoning,
      ...(reasoning > 0 ? { detail: 'Model internal monologue' } : {})
    },
    { id: 'tools' as const, label: 'Tool results', tokens: tools, ...(toolCount > 0 ? { detail: plural(toolCount, 'result', 'results') } : {}) },
    {
      id: 'tool_calls' as const,
      label: 'Tool call args',
      tokens: toolCallArgs,
      ...(toolCallCount > 0 ? { detail: plural(toolCallCount, 'call', 'calls') } : {})
    },
    { id: 'system' as const, label: 'System prompt', tokens: system }
  ].filter((category) => category.tokens > 0)
}

/** Full context view for the composer's context button and popover. */
export function contextView(source: ContextSource, engineHistory?: string | null): ContextView {
  const raw = contextCategories(engineHistory)
  const rawTotal = raw.reduce((sum, category) => sum + category.tokens, 0)
  const reported = source.lastPromptTokens > 0 ? source.lastPromptTokens : 0
  const estimated = reported === 0 && rawTotal > 0
  const usedTokens = reported > 0 ? reported : rawTotal
  let categories = raw.map((category) => ({ ...category }))

  if (usedTokens > 0 && rawTotal > usedTokens) {
    // The chars ÷ 4 estimate overcounted: anchor the rows to the server's real total.
    const scale = usedTokens / rawTotal
    categories = categories.map((category) => ({ ...category, tokens: Math.max(0, Math.round(category.tokens * scale)) }))
    const drift = usedTokens - categories.reduce((sum, category) => sum + category.tokens, 0)
    if (drift !== 0 && categories.length > 0) {
      const largest = categories.reduce((best, category) => (category.tokens > best.tokens ? category : best), categories[0]!)
      largest.tokens = Math.max(0, largest.tokens + drift)
    }
  }

  const categoryTotal = categories.reduce((sum, category) => sum + category.tokens, 0)
  if (usedTokens > 0 && raw.length > 0 && categoryTotal < usedTokens) {
    const overhead = usedTokens - categoryTotal
    const existing = categories.find((category) => category.id === 'system')
    if (existing) {
      existing.tokens += overhead
      existing.label = 'System prompt & tools'
    } else {
      categories = [
        {
          id: 'system',
          label: 'System prompt & tools',
          tokens: overhead,
          detail: 'Instructions, tool schemas and rules'
        },
        ...categories
      ]
    }
  }

  const windowTokens = source.contextLength !== null && source.contextLength > 0 ? source.contextLength : null
  const fraction = windowTokens !== null ? usedTokens / windowTokens : null
  const percent = fraction === null ? null : Math.round(fraction * 100)
  const freeTokens = windowTokens !== null ? Math.max(0, windowTokens - usedTokens) : null
  return {
    usedTokens,
    windowTokens,
    fraction,
    percent,
    categories,
    freeTokens,
    estimated,
    messageCount: contextMessageCount(engineHistory),
    lastCompactedAtMs: source.lastCompactedAtMs
  }
}

function trimFixed(value: number, digits: number): string {
  return value.toFixed(digits).replace(/\.0+$/, '')
}

/** Compact context counts: "41", "41.2K", "67.4K", "200K", "1.5M". */
export function formatContextCount(count: number): string {
  if (!Number.isFinite(count)) return '0'
  const value = Math.max(0, count)
  if (value >= 1_000_000) return `${trimFixed(value / 1_000_000, 1)}M`
  if (value >= 1000) {
    const thousands = value / 1000
    return `${thousands >= 100 ? Math.round(thousands).toString() : trimFixed(thousands, 1)}K`
  }
  return Math.round(value).toLocaleString('en-US')
}

/** "just now" / "12m ago" / "4 hours ago" / "2 days ago". */
export function formatCompactedAgo(compactedAtMs: number, nowMs: number): string {
  const minutes = Math.floor(Math.max(0, nowMs - compactedAtMs) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`
  const days = Math.floor(hours / 24)
  return `${days} ${days === 1 ? 'day' : 'days'} ago`
}
