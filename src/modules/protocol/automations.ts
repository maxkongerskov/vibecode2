// Durable local automation records shared by main's store/scheduler and the renderer.
// Pure data + schedule math: no DOM, no Node, no active-chat assumptions.

export type AutomationFrequency = 'manual' | 'hourly' | 'daily' | 'weekdays' | 'every'
export type AutomationRunStatus = 'running' | 'completed' | 'failed' | 'skipped'

export interface AutomationRun {
  id: string
  startedAt: number
  finishedAt?: number
  status: AutomationRunStatus
  error?: string
  sessionId?: string
}

export interface Automation {
  id: string
  name: string
  prompt: string
  frequency: AutomationFrequency
  /** Local minutes after midnight for daily/weekdays runs. */
  timeOfDayMinutes?: number
  /** Interval in minutes for frequency === 'every'. */
  everyMinutes?: number
  enabled: boolean
  lastRunAt?: number
  createdAt: number
  /** Chat/project this automation is bound to. Required for scheduled execution. */
  sessionId?: string
  projectId?: string
  projectRoot?: string
  /** Bounded recent run history, newest last. */
  runs?: AutomationRun[]
}

export function formatAutomationTime(minutes: number | undefined): string {
  if (minutes === undefined || !Number.isFinite(minutes)) return ''
  const clamped = Math.max(0, Math.min(1439, Math.floor(minutes)))
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`
}

export function parseTimeOfDay(value: string): number | undefined {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) return undefined
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return undefined
  return hours * 60 + minutes
}

export function scheduleLabel(task: Pick<Automation, 'frequency' | 'timeOfDayMinutes' | 'everyMinutes'>): string {
  if (task.frequency === 'manual') return 'Manual only'
  if (task.frequency === 'hourly') return 'Every hour'
  if (task.frequency === 'every') {
    const minutes = Math.max(1, Math.floor(task.everyMinutes ?? 60))
    return minutes === 1 ? 'Every minute' : `Every ${minutes} minutes`
  }
  const time = formatAutomationTime(task.timeOfDayMinutes)
  if (task.frequency === 'weekdays') return `Weekdays${time ? ` at ${time}` : ''}`
  return `Daily${time ? ` at ${time}` : ''}`
}

/** True when a task should run at `now` (main-process scheduler semantics). */
export function automationDue(task: Automation, nowMs: number): boolean {
  if (!task.enabled || task.frequency === 'manual' || task.prompt.trim().length === 0) return false
  const now = new Date(nowMs)
  const last = task.lastRunAt !== undefined ? new Date(task.lastRunAt) : null
  if (task.frequency === 'every') {
    if (task.lastRunAt === undefined) return true
    const minutes = Math.max(1, Math.min(7 * 24 * 60, Math.floor(task.everyMinutes ?? 60)))
    return nowMs - task.lastRunAt >= minutes * 60_000
  }
  if (task.frequency === 'hourly') {
    if (!last) return true
    return (
      now.getFullYear() !== last.getFullYear() ||
      now.getMonth() !== last.getMonth() ||
      now.getDate() !== last.getDate() ||
      now.getHours() !== last.getHours()
    )
  }
  const weekday = now.getDay()
  if (task.frequency === 'weekdays' && (weekday === 0 || weekday === 6)) return false
  if (task.timeOfDayMinutes !== undefined) {
    const currentMinutes = now.getHours() * 60 + now.getMinutes()
    if (currentMinutes < task.timeOfDayMinutes) return false
  }
  if (!last) return true
  return (
    now.getFullYear() !== last.getFullYear() ||
    now.getMonth() !== last.getMonth() ||
    now.getDate() !== last.getDate()
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cleanString(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed && trimmed.length <= max ? trimmed : undefined
}

export function sanitizeAutomationRun(raw: unknown): AutomationRun | null {
  if (!isRecord(raw)) return null
  const id = cleanString(raw.id, 120)
  const status = raw.status
  if (!id || !isFiniteNumber(raw.startedAt)) return null
  if (status !== 'running' && status !== 'completed' && status !== 'failed' && status !== 'skipped') return null
  const error = cleanString(raw.error, 300)
  const sessionId = cleanString(raw.sessionId, 120)
  return {
    id,
    startedAt: raw.startedAt,
    status,
    ...(isFiniteNumber(raw.finishedAt) ? { finishedAt: raw.finishedAt } : {}),
    ...(error ? { error } : {}),
    ...(sessionId ? { sessionId } : {})
  }
}

export function sanitizeAutomation(raw: unknown): Automation | null {
  if (!isRecord(raw)) return null
  const id = cleanString(raw.id, 120)
  const name = cleanString(raw.name, 160)
  const prompt = cleanString(raw.prompt, 20_000)
  const frequency = raw.frequency
  if (!id || !name || !prompt) return null
  if (frequency !== 'manual' && frequency !== 'hourly' && frequency !== 'daily' && frequency !== 'weekdays' && frequency !== 'every') {
    return null
  }
  if (!isFiniteNumber(raw.createdAt) || typeof raw.enabled !== 'boolean') return null
  const timeOfDayMinutes = isFiniteNumber(raw.timeOfDayMinutes)
    ? Math.max(0, Math.min(1439, Math.floor(raw.timeOfDayMinutes)))
    : undefined
  const everyMinutes = isFiniteNumber(raw.everyMinutes)
    ? Math.max(1, Math.min(7 * 24 * 60, Math.floor(raw.everyMinutes)))
    : undefined
  const runs = Array.isArray(raw.runs)
    ? raw.runs.map(sanitizeAutomationRun).filter((run): run is AutomationRun => run !== null).slice(-30)
    : undefined
  const sessionId = cleanString(raw.sessionId, 120)
  const projectId = cleanString(raw.projectId, 120)
  const projectRoot = cleanString(raw.projectRoot, 1000)
  return {
    id,
    name,
    prompt,
    frequency,
    ...(timeOfDayMinutes !== undefined ? { timeOfDayMinutes } : {}),
    ...(everyMinutes !== undefined ? { everyMinutes } : {}),
    enabled: raw.enabled,
    ...(isFiniteNumber(raw.lastRunAt) ? { lastRunAt: raw.lastRunAt } : {}),
    createdAt: raw.createdAt,
    ...(sessionId ? { sessionId } : {}),
    ...(projectId ? { projectId } : {}),
    ...(projectRoot ? { projectRoot } : {}),
    ...(runs && runs.length > 0 ? { runs } : {})
  }
}

export function sanitizeAutomations(raw: unknown): Automation[] | null {
  if (!Array.isArray(raw) || raw.length > 200) return null
  const out: Automation[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    const task = sanitizeAutomation(entry)
    if (!task || seen.has(task.id)) return null
    seen.add(task.id)
    out.push(task)
  }
  return out
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}
