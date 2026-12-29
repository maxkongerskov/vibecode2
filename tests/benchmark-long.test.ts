import { expect, it } from 'vitest'
import { createLongTasks, gradeLong } from '../scripts/benchmark/long-horizon.mjs'

it('reproduces the full repair scripts for a seed', () => {
  const tasks = createLongTasks(123)
  expect(tasks).toEqual(createLongTasks(123))
  expect(tasks[0].files).not.toEqual(createLongTasks(124)[0].files)
  expect(tasks.map(task => task.prompts.length)).toEqual([7, 8, 9])
})

it('requires ordered recovery, real verification output, context growth, compaction and an exact diff', () => {
  const task = createLongTasks(9)[0]
  const metrics = { context: [10, 20, 30, 40, 15, 20, 25], dropped: [6], changed: [task.path], untracked: '' }
  const results = ['missing', 'found', 'repair', 'verify', 'diff', 'final'].map(id => ({
    id, isError: id === 'missing', content: `output\n${task.answer}\n`
  }))
  expect(Object.values(gradeLong(task, metrics, results, task.expected))).toEqual(Array(5).fill(true))
  expect(gradeLong(task, { ...metrics, changed: [task.path, 'other'] }, results, task.expected).diff).toBe(false)
  expect(gradeLong(task, metrics, results.slice(1), 'bad')).toMatchObject({ recovery: false, diff: false })
  expect(gradeLong(task, { ...metrics, context: [], dropped: [] }, results.reverse(), task.expected))
    .toMatchObject({ recovery: false, verification: false, contextGrowth: false, compaction: false })
})
