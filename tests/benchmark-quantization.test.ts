import { expect, it } from 'vitest'
import {
  aggregateQuantizationReports,
  offlineQuantizationFixtureReports,
  renderQuantizationMarkdown,
  resultDigest,
  resultModel,
  resultQuantization
} from '../scripts/benchmark/quantization-lib.mjs'

it('aggregates reports by model, quantization, digest and agent', () => {
  const reports = [
    {
      target: { model: 'qwen3-8b' },
      configuration: { quantization: 'Q4_K_M', modelDigest: 'sha256:abc', model: 'qwen3-8b' },
      results: [
        { agent: 'vibecode2', id: 'a', category: 'context', ok: true, wallMs: 100, steps: 2, toolCalls: 1, toolErrors: 0 },
        { agent: 'vibecode2', id: 'b', category: 'context', ok: false, wallMs: 300, steps: 4, toolCalls: 3, toolErrors: 2 }
      ]
    },
    {
      target: { model: 'qwen3-8b' },
      configuration: { quantization: 'Q8_0', modelDigest: 'sha256:def' },
      results: [{ agent: 'vibecode2', id: 'a', category: 'context', ok: true, wallMs: 90, steps: 2, toolCalls: 1, toolErrors: 0 }]
    }
  ]
  const report = aggregateQuantizationReports(reports, { source: 'unit-test' })
  expect(report.summary).toMatchObject({ groups: 2, models: 1, quantizations: ['Q4_K_M', 'Q8_0'], attempts: 3, passed: 2 })
  const q4 = report.groups.find((group) => group.quantization === 'Q4_K_M')
  expect(q4).toMatchObject({ model: 'qwen3-8b', digest: 'sha256:abc', agent: 'vibecode2', attempts: 2, passed: 1, successRate: 0.5, avgWallMs: 200, avgSteps: 3, toolCalls: 4, toolErrors: 2 })
  expect(q4?.categories.context).toEqual({ attempts: 2, passed: 1 })
  expect(renderQuantizationMarkdown(report)).toContain('Q8_0')
  expect(renderQuantizationMarkdown(report)).toContain('50.0%')
  expect(resultQuantization({}, { configuration: { quantization: 'Q5' } })).toBe('Q5')
  expect(resultModel({}, { target: { model: 'm' } })).toBe('m')
  expect(resultDigest({}, { configuration: { modelDigest: 'd' } })).toBe('d')
})

it('renders a deterministic offline schema fixture grouped by quantization', () => {
  const report = aggregateQuantizationReports(offlineQuantizationFixtureReports(), { source: 'offline-schema-fixture' })
  expect(report.summary.quantizations).toEqual(['MLX-4bit', 'Q4_K_M', 'Q5_K_M', 'Q8_0'])
  expect(report.summary.attempts).toBe(24)
  expect(report.groups).toHaveLength(4)
  expect(renderQuantizationMarkdown(report)).toContain('offline-schema-fixture')
  expect(renderQuantizationMarkdown(report)).not.toMatch(/sk-|apiKey/i)
})
