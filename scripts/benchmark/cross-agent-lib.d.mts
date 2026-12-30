export const DEFAULT_AGENTS: string[]
export const KNOWN_AGENTS: string[]
export const OPENCODE_PROVIDER_ID: string
export interface OpencodeConfig {
  baseURL: string
  model: string
  apiKey?: string | null
  contextLength?: number | null
}
export interface CrossAgentSummary {
  tasks: number
  passed: number
  failed: number
  successRate: number
  avgSteps: number
  avgWallMs: number
  toolCalls: number
  toolErrors: number
  tokensInput: number
  tokensOutput: number
}
export interface CrossAgentResult {
  agent: string
  id: string
  category?: string
  attempt?: number
  ok: boolean
  detail?: string
  wallMs: number
  steps: number
  toolCalls: number
  toolErrors: number
  tokensInput?: number
  tokensOutput?: number
  finishReason?: string
}
export interface CrossAgentReport {
  mode: string
  agents: string[]
  target: { backendKind: string; baseURL: string; model: string }
  configuration: {
    timeoutMs: number
    contextLength: number | null
    parameterCountB: number | null
    repeats: number
    modelDigest: string | null
    quantization?: string | null
    apiKeyConfigured: boolean
  }
  environment: Record<string, unknown>
  summary: {
    byAgent: Record<string, CrossAgentSummary>
    headToHead: Record<string, unknown>
  }
  results: CrossAgentResult[]
}
export function parseAgentList(raw: string | undefined): string[]
export function opencodeProviderConfig(config: OpencodeConfig): {
  providers: Record<
    string,
    {
      name: string
      package: string
      settings: Record<string, unknown>
      models: Record<string, { capabilities: Record<string, unknown>; limit?: { context: number } }>
    }
  >
}
export function opencodeArgs(input: { config: OpencodeConfig; task: { id: string; prompt: string; permission?: string; approvalPolicy?: string } }): string[]
export function parseOpencodeJson(stdout: string): {
  assistantText: string
  assistantMessages: string[]
  steps: number
  toolCalls: number
  toolErrors: number
  toolResults: string[]
  runs: Array<{ command: string; ok: boolean; exitCode?: number; output: string; superseded?: boolean }>
  finishReason: string
  tokensInput: number
  tokensOutput: number
  errors: string[]
}
export function findOpencodeBinary(env?: Record<string, string | undefined>): string | null
export function summarizeAgentResults(results: CrossAgentResult[]): CrossAgentSummary
export function headToHead(results: CrossAgentResult[], agents: string[]): Record<string, unknown>
export function renderCrossAgentMarkdown(report: CrossAgentReport): string

export function findCodexBinary(env?: Record<string, string | undefined>): string | null
export function findClaudeBinary(env?: Record<string, string | undefined>): string | null
export function codexArgs(input: { config: OpencodeConfig; task: { id?: string; prompt: string; permission?: string; approvalPolicy?: string } }): string[]
export function claudeArgs(input: { config: OpencodeConfig; task: { id?: string; prompt: string; permission?: string; approvalPolicy?: string } }): string[]
export function parseCodexJson(stdout: string): ReturnType<typeof parseOpencodeJson>
export function parseClaudeJson(stdout: string): ReturnType<typeof parseOpencodeJson>
