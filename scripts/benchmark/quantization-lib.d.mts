export interface QuantizationGroup {
  model: string
  quantization: string
  digest: string
  agent: string
  attempts: number
  passed: number
  failed: number
  successRate: number
  avgWallMs: number
  avgSteps: number
  toolCalls: number
  toolErrors: number
  tokensInput: number
  tokensOutput: number
  categories: Record<string, { attempts: number; passed: number }>
}
export interface QuantizationReport {
  version: number
  kind: string
  source: string
  generatedAt: string
  groups: QuantizationGroup[]
  summary: { groups: number; models: number; quantizations: string[]; attempts: number; passed: number }
}
export function resultQuantization(row: Record<string, unknown>, report?: Record<string, unknown>): string
export function resultModel(row: Record<string, unknown>, report?: Record<string, unknown>): string
export function resultDigest(row: Record<string, unknown>, report?: Record<string, unknown>): string
export function aggregateQuantizationReports(reports: unknown[], options?: { source?: string }): QuantizationReport
export function renderQuantizationMarkdown(report: QuantizationReport): string
export function offlineQuantizationFixtureReports(): unknown[]
