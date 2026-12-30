import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

function runBudget<T>(body: string): T {
  const source = readFileSync('sidecar/Sources/vibecode2-headless/HardwareBudget.swift', 'utf8')
  const output = execFileSync('swift', ['-'], { encoding: 'utf8', input: `${source}\n${body}` })
  return JSON.parse(output) as T
}

it('hardware-aware fallback windows scale down on smaller unified-memory Macs', () => {
  const results = runBudget<number[]>(`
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
    `)
  expect(results).toEqual([8192, 16384, 32768, 65536, 32768, 65536, 128000])
})

it('recommends opt-in runtime options and adapts to memory, model size and quantization', () => {
  const result = runBudget<{
    smallQ4: { contextLength: number; parallel: number; batchSize: number; gpuLayers: string; estimatedModelGB: number; ollamaOptions: Record<string, number> }
    smallF16: { contextLength: number; parallel: number; gpuLayers: string; estimatedModelGB: number }
    bigQ4: { contextLength: number; parallel: number; batchSize: number; gpuLayers: string; estimatedModelGB: number; ollamaOptions: Record<string, number> }
    hugeQ4: { contextLength: number; gpuLayers: string; note: string }
  }>(`
      let small = HardwareBudget(cpuLabel: "M1", unifiedMemoryGB: 16)
      let big = HardwareBudget(cpuLabel: "M3 Ultra", unifiedMemoryGB: 128)
      let output: [String: Any] = [
        "smallQ4": try JSONSerialization.jsonObject(with: JSONEncoder().encode(small.recommendations(parameterCountB: 8, quantization: "Q4_K_M", compact: true))),
        "smallF16": try JSONSerialization.jsonObject(with: JSONEncoder().encode(small.recommendations(parameterCountB: 8, quantization: "F16", compact: true))),
        "bigQ4": try JSONSerialization.jsonObject(with: JSONEncoder().encode(big.recommendations(parameterCountB: 30, quantization: "Q4_K_M", frontier: true))),
        "hugeQ4": try JSONSerialization.jsonObject(with: JSONEncoder().encode(small.recommendations(parameterCountB: 70, quantization: "Q4_K_M", frontier: true)))
      ]
      print(String(decoding: try JSONSerialization.data(withJSONObject: output), as: UTF8.self))
    `)
  expect(result.smallQ4).toMatchObject({ contextLength: 8192, parallel: 1, batchSize: 512, gpuLayers: 'all' })
  expect(result.smallQ4.ollamaOptions).toMatchObject({ num_ctx: 8192, num_parallel: 1, num_batch: 512 })
  expect(result.smallQ4.estimatedModelGB).toBeLessThan(result.smallF16.estimatedModelGB)
  expect(result.smallF16.gpuLayers).toBe('partial')
  expect(result.smallF16.contextLength).toBeLessThanOrEqual(8192)
  expect(result.bigQ4).toMatchObject({ contextLength: 128000, parallel: 2, batchSize: 2048, gpuLayers: 'all' })
  expect(result.bigQ4.estimatedModelGB).toBeGreaterThan(20)
  expect(result.hugeQ4.gpuLayers).toBe('partial')
  expect(result.hugeQ4.contextLength).toBeLessThanOrEqual(8192)
  expect(result.hugeQ4.note).toContain('partial offload')
})
