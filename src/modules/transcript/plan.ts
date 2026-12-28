// Parse AgentCore's rendered plan checklist (`Plan.renderedChecklist()`), delivered as
// the result text of create_plan / update_todo / revise_plan / exit_plan_mode, into
// the transcript's plan card model.
export type PlanStepStatus = 'pending' | 'inProgress' | 'done' | 'failed' | 'skipped'

export interface ParsedPlan {
  goal: string
  steps: { id: string; status: PlanStepStatus; text: string; result?: string }[]
  complete: number
  total: number
}

const MARKERS: Record<string, PlanStepStatus> = {
  ' ': 'pending',
  '~': 'inProgress',
  x: 'done',
  '!': 'failed',
  '-': 'skipped'
}

const STEP = /^(\d+)\.\s+\[(.)\]\s+(.*)$/
const PROGRESS = /^Progress:\s+(\d+)\/(\d+)\s+complete$/

/** Parse the checklist out of a tool result (tolerating leading prose), or null. */
export function parsePlanChecklist(content: string): ParsedPlan | null {
  const start = content.indexOf('Plan — ')
  if (start === -1) return null
  const lines = content.slice(start).split(/\r?\n/)
  const header = lines[0] ?? ''
  const goal = header.replace(/^Plan —\s*/, '').trim()
  if (!goal) return null
  const steps: ParsedPlan['steps'] = []
  let complete = 0
  let total = 0
  for (const rawLine of lines.slice(1)) {
    const line = rawLine.trimEnd()
    const step = STEP.exec(line)
    if (step) {
      const id = step[1] as string
      const status = MARKERS[step[2] as string]
      if (!status) continue
      const body = (step[3] ?? '').trim()
      const arrow = body.lastIndexOf(' → ')
      const text = arrow === -1 ? body : body.slice(0, arrow).trim()
      const result = arrow === -1 ? undefined : body.slice(arrow + 3).trim()
      steps.push({ id, status, text, ...(result ? { result } : {}) })
      continue
    }
    const progress = PROGRESS.exec(line.trim())
    if (progress) {
      complete = Number(progress[1])
      total = Number(progress[2])
    }
  }
  if (steps.length === 0) return null
  return { goal, steps, complete, total: total || steps.length }
}

/** Plan tools whose result text carries the checklist (hidden as raw tool cards in Standard). */
export const PLAN_TOOLS = new Set(['create_plan', 'update_todo', 'revise_plan', 'exit_plan_mode'])
