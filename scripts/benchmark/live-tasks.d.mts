export interface LiveBenchmarkTask {
  id: string
  category: string
  permission?: string
  files?: Record<string, string>
  prompt: string
  verify?: (ctx: {
    root: string
    transcript?: unknown[]
    results?: unknown[]
    toolResults?: string[]
    assistantText?: string
    read(path: string): string
    exists(path: string): boolean
  }) => void | boolean
}

export function createLiveBenchmarkTasks(): LiveBenchmarkTask[]

export function createAdversarialLiveTasks(): LiveBenchmarkTask[]
