export const COMPACTION_METHODS: string[]
export interface CompactionRow {
  method: string
  windowTokens: number
  inputTokens: number
  triggerTokens: number
  triggered: boolean
  retentionTokens: number
  summaryTokens: number
  recentTokens: number
  retainedTokens: number
  droppedTokens: number
  reductionRatio: number
  recentMessages: number
  droppedMessages: number
  windowCompliant: boolean
  factsRetained: number
  factsTotal: number
  factsCoverage: number
  missingFacts: string[]
  recentMarkerRetained: boolean
}
export interface CompactionBenchmarkReport {
  version: number
  mode: string
  fixture: { turns: number; filler: number; factCount: number; inputTokens: number }
  windows: number[]
  summary: { byMethod: Record<string, { windows: number; avgFactsCoverage: number; avgReductionRatio: number; avgRetainedTokens: number; allWindowCompliant: boolean; allRecentMarkersRetained: boolean; minFactsRetained: number; maxFactsTotal: number }> }
  rows: CompactionRow[]
}
export function estimateTokens(text: string): number
export function conversationTokens(messages: Array<Record<string, unknown>>): number
export function createCompactionFixture(options?: { turns?: number; filler?: number }): { messages: Array<{ id: string; role: string; content: string }>; facts: string[] }
export function compactWithMethod(method: string, messages: Array<Record<string, unknown>>, options: { facts: string[]; windowTokens: number; retentionTokens?: number }): CompactionRow & { method: string }
export function runCompactionBenchmark(options?: { turns?: number; filler?: number; windows?: number[] }): CompactionBenchmarkReport
export function renderCompactionMarkdown(report: CompactionBenchmarkReport): string
