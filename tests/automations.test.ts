import { describe, expect, it } from 'vitest'
import { automationDue, formatAutomationTime, parseTimeOfDay, sanitizeAutomations, scheduleLabel, type Automation } from '@modules/session'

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


describe('durable automation records', () => {
  it('supports interval schedules and validates target-bound records', () => {
    const task: Automation = {
      ...base,
      frequency: 'every',
      everyMinutes: 15,
      lastRunAt: 0,
      sessionId: 's-1',
      projectId: 'p-1',
      projectRoot: '/tmp/project'
    }
    expect(scheduleLabel(task)).toBe('Every 15 minutes')
    expect(automationDue(task, 14 * 60_000)).toBe(false)
    expect(automationDue(task, 15 * 60_000)).toBe(true)
    const sanitized = sanitizeAutomations([
      { ...task, runs: [{ id: 'r1', startedAt: 1, status: 'completed' }] }
    ])
    expect(sanitized?.[0]).toMatchObject({
      id: 'a1',
      frequency: 'every',
      everyMinutes: 15,
      sessionId: 's-1',
      projectId: 'p-1',
      runs: [{ id: 'r1', status: 'completed' }]
    })
    expect(sanitizeAutomations([{ ...base, id: '' }])).toBeNull()
    expect(sanitizeAutomations([{ ...base, frequency: 'cron' }])).toBeNull()
  })
})
