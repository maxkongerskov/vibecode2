import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('honours tiny UTF-8 output budgets including the truncation marker', () => {
  const source = readFileSync('sidecar/Sources/vibecode2-headless/OutputBudget.swift', 'utf8')
  const output = execFileSync('swift', ['-'], {
    encoding: 'utf8',
    input: `${source}
      let text = String(repeating: "🍎", count: 20)
      let results = (0...80).map { OutputBudget.trim(text, maxBytes: $0) }
      print(String(decoding: try JSONEncoder().encode(results), as: UTF8.self))
    `
  })
  const results: string[] = JSON.parse(output)
  expect(results[80]).toBe('🍎'.repeat(20))
  expect(results[4]).toBe('🍎')
  for (const [limit, text] of results.entries()) {
    expect(Buffer.byteLength(text), `limit ${limit}`).toBeLessThanOrEqual(limit)
    expect(text).not.toContain('\uFFFD')
  }
}, 30_000)
