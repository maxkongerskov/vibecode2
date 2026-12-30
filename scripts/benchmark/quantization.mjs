#!/usr/bin/env node
// Aggregate quantization-aware evaluation reports.
//   node scripts/benchmark/quantization.mjs --input report-a.json report-b.json [--out dir]
//   node scripts/benchmark/quantization.mjs --fixture --out benchmarks/results
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  aggregateQuantizationReports,
  offlineQuantizationFixtureReports,
  renderQuantizationMarkdown
} from './quantization-lib.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
function values(flag) {
  const out = []
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === flag && args[i + 1]) out.push(args[++i])
    else if (args[i].startsWith(`${flag}=`)) out.push(args[i].slice(flag.length + 1))
  }
  return out
}
function value(flag, fallback) {
  return values(flag)[0] ?? fallback
}
const fixture = args.includes('--fixture')
const inputs = values('--input')
const outDir = resolve(value('--out', join(repoRoot, 'benchmarks', 'results')))
const reports = fixture
  ? offlineQuantizationFixtureReports()
  : inputs.map((file) => JSON.parse(readFileSync(resolve(file), 'utf8')))
if (reports.length === 0) {
  console.error('quantization-report FAIL: pass --input <report.json> ... or --fixture')
  process.exit(1)
}
const report = aggregateQuantizationReports(reports, {
  source: fixture
    ? 'offline-schema-fixture (not live model evidence)'
    : inputs
        .map((file) => `${basename(dirname(resolve(file)))}/${basename(file)}`)
        .join(', ')
})
mkdirSync(outDir, { recursive: true })
const jsonPath = join(outDir, 'quantization-latest.json')
const markdownPath = join(outDir, 'quantization-latest.md')
writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`)
writeFileSync(markdownPath, renderQuantizationMarkdown(report))
console.log(renderQuantizationMarkdown(report))
console.log(`Reports written to ${jsonPath} and ${markdownPath}`)
