interface Repair {
  prompts: string[]
  files: Record<string, string>
  path: string
  answer: number
  expected: string
}
export function createLongTasks(seed?: number): Repair[]
export function gradeLong(task: Repair,
  metrics: { context: number[]; dropped: number[]; changed: string[]; untracked: string },
  results: { id: string; isError: boolean; content: string }[], actual: string
): Record<string, boolean>
