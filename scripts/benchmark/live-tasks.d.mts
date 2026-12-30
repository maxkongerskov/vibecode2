export interface LiveBenchmarkTask {
  id: string
  category: string
  permission?: string
  approvalPolicy?: string
  outputs?: string[]
  files?: Record<string, string>
  prompt: string
  verify?: (ctx: {
    root: string
    transcript?: unknown[]
    results?: unknown[]
    toolResults?: string[]
    runs?: Array<{ command: string; ok: boolean; output: string; exitCode?: number; superseded?: boolean }>
    assistantText?: string
    assistantMessages?: string[]
    read(path: string): string
    exists(path: string): boolean
  }) => void | boolean
}

export function createLiveBenchmarkTasks(): LiveBenchmarkTask[]

export function createAdversarialLiveTasks(): LiveBenchmarkTask[]
export function normalFinish(agent: string, reason: string): boolean
