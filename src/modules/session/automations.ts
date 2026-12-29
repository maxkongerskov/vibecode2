// Local scheduled prompts for the open desk: hourly, daily or weekday runs while the
// app is open. Pure schedule math + a tiny browser-local persistence helper.

export type AutomationFrequency = 'manual' | 'hourly' | 'daily' | 'weekdays'

export interface Automation {
  id: string
  name: string
  prompt: string
  frequency: AutomationFrequency
  /** Local minutes after midnight for daily/weekdays runs. */
  timeOfDayMinutes?: number
  enabled: boolean
  lastRunAt?: number
  createdAt: number
}

export const AUTOMATION_STORAGE_KEY = 'vibecode2.automations.v1'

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

export function scheduleLabel(task: Pick<Automation, 'frequency' | 'timeOfDayMinutes'>): string {
  if (task.frequency === 'manual') return 'Manual only'
  if (task.frequency === 'hourly') return 'Every hour'
  const time = formatAutomationTime(task.timeOfDayMinutes)
  if (task.frequency === 'weekdays') return `Weekdays${time ? ` at ${time}` : ''}`
  return `Daily${time ? ` at ${time}` : ''}`
}

/** True when a task should run at `now` — app-open scheduler semantics. */
export function automationDue(task: Automation, nowMs: number): boolean {
  if (!task.enabled || task.frequency === 'manual' || task.prompt.trim().length === 0) return false
  const now = new Date(nowMs)
  const last = task.lastRunAt ? new Date(task.lastRunAt) : null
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

export function loadAutomations(): Automation[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(AUTOMATION_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((entry): entry is Automation => typeof entry === 'object' && entry !== null && typeof (entry as Automation).id === 'string')
  } catch {
    return []
  }
}

export function saveAutomations(tasks: Automation[]): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(AUTOMATION_STORAGE_KEY, JSON.stringify(tasks))
  } catch {
    // storage unavailable: keep in-memory list for this session
  }
}
