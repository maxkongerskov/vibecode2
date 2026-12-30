interface Repair {
  prompts: string[]
  files: Record<string, string>
  path: string
  answer: number
  expected: string
  endurance?: boolean
  realistic?: boolean
  sentinel?: string
  turns?: number
}
export function createLongTasks(seed?: number): Repair[]
export function createEnduranceTask(seed?: number, turns?: number): Repair & { endurance: true; sentinel: string; turns: number; script: unknown[] }
export function gradeLong(task: Repair,
  metrics: { context: number[]; dropped: number[]; changed: string[]; untracked: string; missingFactTurns?: number[] },
  results: { id: string; name: string; arguments?: string; shellExitCode?: number; isError: boolean; content: string }[], actual?: string
): Record<string, boolean>
