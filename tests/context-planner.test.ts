import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('context planner respects exact thresholds, pinned costs, profile retention and repeated compaction', () => {
  const source = readFileSync('sidecar/Sources/vibecode2-headless/ContextPlanner.swift', 'utf8')
  const output = execFileSync('swift', ['-'], { encoding: 'utf8', input: `${source}
    let local = ContextPlanner(window: 1000, compact: true)
    let large = ContextPlanner(window: 1000, compact: false)
    func keep(_ plan: ContextPlanner, _ costs: [Int]) -> [Int] {
        plan.retain(costs: costs, system: 50, schemas: 50, required: [costs.count - 1]) ?? [-1]
    }
    let costs = [20, 600, 100, 90]
    let kept = keep(large, costs)
    let tiny = ContextPlanner(window: 1, compact: true)
    let huge = ContextPlanner(window: Int.max, compact: false)
    let results = [keep(local, [100,499]), keep(local, [100,500]), keep(local, [775]), keep(local, [776]),
                   keep(local, costs), kept, keep(large, kept.map { costs[$0] }), keep(tiny, [1]),
                   [huge.output, huge.toolBytes, huge.maxSteps, huge.maxCalls]]
    print(String(decoding: try JSONEncoder().encode(results), as: UTF8.self))
  ` })
  expect(JSON.parse(output)).toEqual([[0, 1], [1], [0], [-1], [2, 3], [0, 2, 3], [0, 1, 2], [-1], [8192, 32768, 30, 64]])
})
