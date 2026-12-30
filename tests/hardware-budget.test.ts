import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('hardware-aware fallback windows scale down on smaller unified-memory Macs', () => {
  const source = readFileSync('sidecar/Sources/vibecode2-headless/HardwareBudget.swift', 'utf8')
  const output = execFileSync('swift', ['-'], {
    encoding: 'utf8',
    input: `${source}
      let small = HardwareBudget(cpuLabel: "M1", unifiedMemoryGB: 16)
      let mid = HardwareBudget(cpuLabel: "M2 Pro", unifiedMemoryGB: 32)
      let big = HardwareBudget(cpuLabel: "M3 Ultra", unifiedMemoryGB: 512)
      let results = [
        small.recommendedWindow(compact: true, frontier: false),
        small.recommendedWindow(compact: false, frontier: false),
        small.recommendedWindow(compact: false, frontier: true),
        mid.recommendedWindow(compact: false, frontier: true),
        big.recommendedWindow(compact: true, frontier: false),
        big.recommendedWindow(compact: false, frontier: false),
        big.recommendedWindow(compact: false, frontier: true)
      ]
      print(String(decoding: try JSONEncoder().encode(results), as: UTF8.self))
    `
  })
  expect(JSON.parse(output)).toEqual([8192, 16384, 32768, 65536, 32768, 65536, 128000])
})
