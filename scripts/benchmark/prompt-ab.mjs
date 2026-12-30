#!/usr/bin/env node
// Compare two opt-in live benchmark reports (with vs without family guidance).
// Does not run models itself; see docs/PROMPT-AB.md for the two-run procedure.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { comparePromptAB, renderPromptABMarkdown } from './prompt-ab-lib.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
function flag(name) {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}
const baselinePath = flag('--with')
const variantPath = flag('--without')
const agentFilter = flag('--agent')
const outDir = resolve(flag('--out') ?? join(repoRoot, 'benchmarks', 'results'))
if (!baselinePath || !variantPath) {
  console.error('prompt-ab FAIL: pass --with <report.json> --without <report.json>')
  process.exit(1)
}
const loadReport = (path) => {
  const report = JSON.parse(readFileSync(resolve(path), 'utf8'))
  if (!agentFilter) return report
  return { ...report, results: (report.results ?? []).filter((row) => row.agent === agentFilter) }
}
const report = comparePromptAB(loadReport(baselinePath), loadReport(variantPath))
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'prompt-ab-latest.json'), `${JSON.stringify(report, null, 2)}\n`)
writeFileSync(join(outDir, 'prompt-ab-latest.md'), renderPromptABMarkdown(report))
console.log(renderPromptABMarkdown(report))
