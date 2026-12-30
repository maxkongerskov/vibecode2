// Automation UI helpers: shared pure schedule/record code lives in protocol so the
// main-process store and scheduler use the exact same validation and schedule math.
// `loadAutomations`/`saveAutomations` are legacy localStorage shims; the desktop shell
// stores automations in the workspace store (workspace:automations:*).

export {
  automationDue,
  formatAutomationTime,
  parseTimeOfDay,
  sanitizeAutomation,
  sanitizeAutomationRun,
  sanitizeAutomations,
  scheduleLabel,
  type Automation,
  type AutomationFrequency,
  type AutomationRun,
  type AutomationRunStatus
} from '@modules/protocol'

import type { Automation } from '@modules/protocol'

export const AUTOMATION_STORAGE_KEY = 'vibecode2.automations.v1'

/** @deprecated legacy window-local list; production uses workspace:automations:list. */
export function loadAutomations(): Automation[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(AUTOMATION_STORAGE_KEY)
    if (!raw) return []
    return JSON.parse(raw) as Automation[]
  } catch {
    return []
  }
}

/** @deprecated legacy window-local list; production uses workspace:automations:save. */
export function saveAutomations(tasks: Automation[]): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(AUTOMATION_STORAGE_KEY, JSON.stringify(tasks))
  } catch {
    // storage unavailable
  }
}
