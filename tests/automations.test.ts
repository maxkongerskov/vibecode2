import { describe, expect, it } from 'vitest'
import { automationDue, formatAutomationTime, parseTimeOfDay, scheduleLabel, type Automation } from '@modules/session'

const base: Automation = {
  id: 'a1',
  name: 'Test sweep',
  prompt: 'Run tests',
  frequency: 'daily',
  timeOfDayMinutes: 9 * 60,
  enabled: true,
  createdAt: 0
}

describe('local automations', () => {
  it('formats and parses times and schedules', () => {
    expect(formatAutomationTime(540)).toBe('09:00')
    expect(parseTimeOfDay('09:05')).toBe(545)
    expect(parseTimeOfDay('24:00')).toBeUndefined()
    expect(scheduleLabel(base)).toBe('Daily at 09:00')
    expect(scheduleLabel({ frequency: 'weekdays', timeOfDayMinutes: 600 })).toBe('Weekdays at 10:00')
    expect(scheduleLabel({ frequency: 'hourly' })).toBe('Every hour')
  })

  it('fires daily tasks after their time once per day, weekdays skip weekends, manual never fires', () => {
    const at = (iso: string) => new Date(iso).getTime()
    expect(automationDue(base, at('2026-12-29T08:59:00'))).toBe(false)
    expect(automationDue(base, at('2026-12-29T09:00:00'))).toBe(true)
    expect(automationDue({ ...base, lastRunAt: at('2026-12-29T09:01:00') }, at('2026-12-29T18:00:00'))).toBe(false)
    expect(automationDue({ ...base, frequency: 'weekdays' }, at('2026-12-27T10:00:00'))).toBe(false)
    expect(automationDue({ ...base, frequency: 'manual' }, at('2026-12-29T10:00:00'))).toBe(false)
    expect(automationDue({ ...base, enabled: false }, at('2026-12-29T10:00:00'))).toBe(false)
  })

  it('hourly tasks fire when the hour changes', () => {
    const task: Automation = { ...base, frequency: 'hourly', lastRunAt: new Date('2026-12-29T09:30:00').getTime() }
    expect(automationDue(task, new Date('2026-12-29T09:45:00').getTime())).toBe(false)
    expect(automationDue(task, new Date('2026-12-29T10:00:00').getTime())).toBe(true)
  })
})
