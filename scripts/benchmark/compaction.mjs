#!/usr/bin/env node
// Offline compaction comparative benchmark. Never calls a model or network.
// Writes benchmarks/results/compaction-latest.{json,md} (or --out <dir>).
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { flagValue } from './live-config.mjs'
import { renderCompactionMarkdown, runCompactionBenchmark } from './compaction-lib.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const outDir = resolve(flagValue(args, 'out') ?? join(repoRoot, 'benchmarks', 'results'))
const report = runCompactionBenchmark()
mkdirSync(outDir, { recursive: true })
const jsonPath = join(outDir, 'compaction-latest.json')
const markdownPath = join(outDir, 'compaction-latest.md')
writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`)
writeFileSync(markdownPath, renderCompactionMarkdown(report))
console.log(renderCompactionMarkdown(report))
console.log(`Reports written to ${jsonPath} and ${markdownPath}`)
