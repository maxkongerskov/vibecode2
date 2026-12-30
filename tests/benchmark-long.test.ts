import { expect, it } from 'vitest'
import { createEnduranceTask, createLongTasks, gradeLong } from '../scripts/benchmark/long-horizon.mjs'

it('reproduces the full repair scripts for a seed', () => {
  const tasks = createLongTasks(123)
  expect(tasks).toEqual(createLongTasks(123))
  expect(tasks[0].files).not.toEqual(createLongTasks(124)[0].files)
  expect(tasks.map(task => task.prompts.length)).toEqual([7, 8, 9, 6])
})

it('requires ordered recovery, real verification output, context growth, compaction and an exact diff', () => {
  const task = createLongTasks(9)[0]
  const metrics = { context: [10, 20, 30, 40, 15, 20, 25], dropped: [6], changed: [task.path], untracked: '' }
  const results = ['missing', 'found', 'before', 'repair', 'verify', 'diff', 'final'].map(id => ({
    id, name: id === 'repair' ? 'edit_file' : ['missing', 'found'].includes(id) ? 'read_file' : 'run_shell',
    shellExitCode: 0, isError: id === 'missing',
    arguments: JSON.stringify({ command: id === 'diff' ? 'git diff --no-ext-diff' : `node ${task.path}` }),
    content: `$ command\n[seatbelt: session]\n[exit 0]\n${id === 'diff' ? `+++ b/${task.path}\n+${task.expected}` : id === 'before' ? '9.5' : task.answer}\n`
  }))
  expect(Object.values(gradeLong(task, metrics, results, task.expected))).toEqual(Array(5).fill(true))
  expect(gradeLong(task, { ...metrics, changed: [task.path, 'other'] }, results, task.expected).diff).toBe(false)
  expect(gradeLong(task, metrics, results.slice(1), 'bad')).toMatchObject({ recovery: false, diff: false })
  expect(gradeLong(task, metrics, results.map(r => ({ ...r, shellExitCode: 1 })), task.expected).verification).toBe(false)
  expect(gradeLong(task, metrics, results.map(r => ({ ...r, arguments: '{"command":"echo 42"}' })), task.expected).verification).toBe(false)
  for (const id of ['before', 'diff', 'final']) {
    const missing = results.map(r => r.id === id ? { ...r, content: '' } : r)
    expect(gradeLong(task, metrics, missing, task.expected).verification).toBe(false)
  }
  expect(gradeLong(task, metrics, [...results, { ...results[0], id: 'unexpected' }], task.expected).recovery).toBe(false)
  expect(gradeLong(task, { ...metrics, context: [], dropped: [] }, results.reverse(), task.expected))
    .toMatchObject({ recovery: false, verification: false, contextGrowth: false, compaction: false })
})

it('builds a deterministic 100-turn endurance fixture with bounded grading checks', () => {
  const task = createEnduranceTask(47, 100)
  expect(task.prompts).toHaveLength(100)
  expect(task.script).toHaveLength(200)
  expect(task.prompts[0]).toContain(task.sentinel)
  expect(JSON.stringify([task.prompts.slice(1), task.script, task.files])).not.toContain(task.sentinel)
  const metrics = { context: Array(100).fill(5000), dropped: [9, 20], changed: [], untracked: '', missingFactTurns: [] }
  const results = Array.from({ length: 100 }, (_, index) => ({
    id: `soak-read-${index}`, name: 'read_file', isError: false, content: 'notes'
  }))
  expect(Object.values(gradeLong(task, metrics, results))).toEqual(Array(6).fill(true))
  expect(gradeLong(task, { ...metrics, dropped: [] }, results).compaction).toBe(false)
  expect(gradeLong(task, { ...metrics, missingFactTurns: [21] }, results).factInProviderInputs).toBe(false)
})
