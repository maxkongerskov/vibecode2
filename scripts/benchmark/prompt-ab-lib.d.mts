export interface PromptABReport {
  version: number
  kind: string
  baseline: { attempts: number; passed: number; successRate: number; toolErrors: number; tokens: number; wallMs: number; byTask: Record<string, boolean> }
  variant: { attempts: number; passed: number; successRate: number; toolErrors: number; tokens: number; wallMs: number; byTask: Record<string, boolean> }
  deltaSuccessPoints: number | null
  decision: string
  reason: string
  flippedTasks: string[]
}
export function reportOutcome(report: Record<string, unknown>): PromptABReport['baseline']
export function comparePromptAB(withGuidance: Record<string, unknown>, withoutGuidance: Record<string, unknown>): PromptABReport
export function renderPromptABMarkdown(report: PromptABReport): string
