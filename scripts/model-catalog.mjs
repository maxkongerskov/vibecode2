#!/usr/bin/env node
// Model compatibility catalog maintenance + validation.
//   node scripts/model-catalog.mjs          validate JSON and regenerate the Swift loader
//   node scripts/model-catalog.mjs --check  validate + fail if the generated Swift file is stale
// Source of truth: src/modules/engine-bridge/model-catalog.json.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const catalogPath = join(root, 'src/modules/engine-bridge/model-catalog.json')
const swiftPath = join(root, 'sidecar/Sources/vibecode2-headless/ModelCatalog.generated.swift')
const check = process.argv.includes('--check')
const EFFORTS = new Set(['off', 'low', 'medium', 'high', 'max'])

function normalizeId(raw) {
  let id = String(raw).trim().toLowerCase()
  if (id.includes('/')) id = id.slice(id.lastIndexOf('/') + 1)
  id = id.replace(/\.(gguf|safetensors|bin|mlx)$/i, '')
  id = id.replace(/:(latest)$/i, '')
  id = id.replace(/:/g, '-')
  let previous = ''
  while (previous !== id) {
    previous = id
    id = id.replace(/[-_](?:(?:ud|imatrix)[-_])?(?:iq\d(?:_[a-z0-9]+)*|q\d(?:_[a-z0-9]+)*|f16|bf16|fp16|4bit|8bit)$/i, '')
    id = id.replace(/-(gguf|mlx|safetensors|instruct|it)$/i, '')
    id = id.replace(/-20\d{2}[-_]?\d{2}[-_]?\d{2}$/i, '')
  }
  id = id.replace(/^gemma(\d)/i, 'gemma-$1')
  id = id.replace(/^llama(\d)/i, 'llama-$1')
  return id
}

export function validateCatalog(catalog) {
  const errors = []
  if (!catalog || typeof catalog !== 'object') return ['catalog must be an object']
  if (catalog.schemaVersion !== 2) errors.push('schemaVersion must be 2')
  if (typeof catalog.version !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(catalog.version)) {
    errors.push('version must be YYYY-MM-DD')
  }
  if (!Array.isArray(catalog.models)) return [...errors, 'models must be an array']
  if (catalog.models.length < 30) errors.push(`expected at least 30 curated models, got ${catalog.models.length}`)
  const ids = new Set()
  const aliases = new Set()
  for (const [index, entry] of catalog.models.entries()) {
    const label = entry?.id ?? `#${index}`
    if (!entry || typeof entry !== 'object') { errors.push(`model ${label} must be an object`); continue }
    if (typeof entry.id !== 'string' || !entry.id.trim()) errors.push(`model ${label} missing id`)
    const normalized = normalizeId(entry.id ?? '')
    if (ids.has(normalized)) errors.push(`duplicate normalized id: ${normalized}`)
    ids.add(normalized)
    for (const alias of entry.aliases ?? []) {
      const a = normalizeId(alias)
      if (a === normalized) continue // harmless alias equal to its canonical id
      if (aliases.has(a) || (ids.has(a) && a !== normalized)) errors.push(`duplicate alias: ${alias}`)
      aliases.add(a)
    }
    if (entry.contextLength !== undefined && (!Number.isInteger(entry.contextLength) || entry.contextLength <= 0)) {
      errors.push(`${label}: contextLength must be a positive integer`)
    }
    if (entry.maxInputTokens !== undefined && entry.contextLength !== undefined && entry.maxInputTokens > entry.contextLength) {
      errors.push(`${label}: maxInputTokens exceeds contextLength`)
    }
    if (entry.maxOutputTokens !== undefined && entry.contextLength !== undefined && entry.maxOutputTokens > entry.contextLength) {
      errors.push(`${label}: maxOutputTokens exceeds contextLength`)
    }
    if (entry.parameterCountB !== undefined && (!(entry.parameterCountB > 0))) {
      errors.push(`${label}: parameterCountB must be positive`)
    }
    for (const flag of ['supportsTools', 'supportsThinking', 'supportsVision']) {
      if (entry[flag] !== undefined && typeof entry[flag] !== 'boolean') errors.push(`${label}: ${flag} must be boolean`)
    }
    if (entry.reasoning !== undefined) {
      const r = entry.reasoning
      if (!Array.isArray(r.levels) || r.levels.length === 0) errors.push(`${label}: reasoning.levels must be non-empty`)
      else if (r.levels.some((level) => !EFFORTS.has(level))) errors.push(`${label}: unknown reasoning level`)
      if (!Array.isArray(r.levels) || !r.levels.includes(r.defaultLevel)) errors.push(`${label}: defaultLevel not in levels`)
      if (r.toggle === true && Array.isArray(r.levels) && !r.levels.includes('off')) errors.push(`${label}: toggle requires off`)
      if (r.minBudgetTokens !== undefined && r.minBudgetTokens <= 0) errors.push(`${label}: minBudgetTokens must be positive`)
      if (r.minBudgetTokens !== undefined && r.maxBudgetTokens !== undefined && r.maxBudgetTokens < r.minBudgetTokens) {
        errors.push(`${label}: maxBudgetTokens < minBudgetTokens`)
      }
    }
    if (entry.sampling !== undefined) {
      const { temperature, topP } = entry.sampling
      if (temperature !== undefined && !(temperature >= 0 && temperature <= 2)) errors.push(`${label}: temperature out of range`)
      if (topP !== undefined && !(topP > 0 && topP <= 1)) errors.push(`${label}: topP out of range`)
    }
    if (entry.compatibility !== undefined) {
      const c = entry.compatibility
      if (c.maxTokensField !== undefined && !['max_tokens', 'max_completion_tokens'].includes(c.maxTokensField)) {
        errors.push(`${label}: invalid compatibility.maxTokensField`)
      }
      if (c.reasoningField !== undefined && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(c.reasoningField)) {
        errors.push(`${label}: invalid compatibility.reasoningField`)
      }
      if (c.cacheFormat !== undefined && !['anthropic', 'alibaba'].includes(c.cacheFormat)) {
        errors.push(`${label}: invalid compatibility.cacheFormat`)
      }
      if (c.mediaInput !== undefined && !['assets', 'state', 'root'].includes(c.mediaInput)) {
        errors.push(`${label}: invalid compatibility.mediaInput`)
      }
    }
  }
  return errors
}

function swiftString(value) {
  return JSON.stringify(value)
}

function swiftOptionalString(value) {
  return value === undefined || value === null ? 'nil' : swiftString(value)
}

function swiftOptionalInt(value) {
  return value === undefined || value === null ? 'nil' : String(Math.trunc(value))
}

function swiftOptionalDouble(value) {
  return value === undefined || value === null ? 'nil' : String(value)
}

function swiftOptionalBool(value) {
  return value === undefined || value === null ? 'nil' : String(value === true)
}

export function renderSwift(catalog) {
  const lines = []
  lines.push('// Generated by scripts/model-catalog.mjs from src/modules/engine-bridge/model-catalog.json.')
  lines.push('// Do not edit by hand — run `npm run catalog:gen`.')
  lines.push('import Foundation')
  lines.push('')
  lines.push('enum BundledModelCatalog {')
  lines.push(`    static let version = ${swiftString(catalog.version)}`)
  lines.push('')
  lines.push('    struct Reasoning: Sendable {')
  lines.push('        let toggle: Bool')
  lines.push('        let levels: [String]')
  lines.push('        let defaultLevel: String')
  lines.push('        let minBudgetTokens: Int?')
  lines.push('        let maxBudgetTokens: Int?')
  lines.push('    }')
  lines.push('')
  lines.push('    struct Entry: Sendable {')
  lines.push('        let id: String')
  lines.push('        let aliases: [String]')
  lines.push('        let family: String?')
  lines.push('        let contextLength: Int?')
  lines.push('        let maxInputTokens: Int?')
  lines.push('        let maxOutputTokens: Int?')
  lines.push('        let parameterCountB: Double?')
  lines.push('        let supportsTools: Bool?')
  lines.push('        let supportsThinking: Bool?')
  lines.push('        let supportsVision: Bool?')
  lines.push('        let reasoning: Reasoning?')
  lines.push('        let promptStrategy: String?')
  lines.push('    }')
  lines.push('')
  lines.push('    static let entries: [Entry] = [')
  for (const entry of catalog.models) {
    const r = entry.reasoning
    const reasoning = r
      ? `Reasoning(toggle: ${r.toggle === true}, levels: [${r.levels.map((l) => swiftString(l)).join(', ')}], defaultLevel: ${swiftString(r.defaultLevel)}, minBudgetTokens: ${swiftOptionalInt(r.minBudgetTokens)}, maxBudgetTokens: ${swiftOptionalInt(r.maxBudgetTokens)})`
      : 'nil'
    const aliases = entry.aliases?.length ? `[${entry.aliases.map((a) => swiftString(a)).join(', ')}]` : '[]'
    lines.push(
      `        Entry(id: ${swiftString(entry.id)}, aliases: ${aliases}, family: ${swiftOptionalString(entry.family)}, ` +
      `contextLength: ${swiftOptionalInt(entry.contextLength)}, maxInputTokens: ${swiftOptionalInt(entry.maxInputTokens)}, ` +
      `maxOutputTokens: ${swiftOptionalInt(entry.maxOutputTokens)}, parameterCountB: ${swiftOptionalDouble(entry.parameterCountB)}, ` +
      `supportsTools: ${swiftOptionalBool(entry.supportsTools)}, supportsThinking: ${swiftOptionalBool(entry.supportsThinking)}, ` +
      `supportsVision: ${swiftOptionalBool(entry.supportsVision)}, reasoning: ${reasoning}, ` +
      `promptStrategy: ${swiftOptionalString(entry.promptStrategy)}),`
    )
  }
  lines.push('    ]')
  lines.push('')
  lines.push('    private static let exactIndex: [String: Entry] = {')
  lines.push('        var map: [String: Entry] = [:]')
  lines.push('        for entry in entries {')
  lines.push('            map[normalize(entry.id)] = entry')
  lines.push('            for alias in entry.aliases { map[normalize(alias)] = entry }')
  lines.push('        }')
  lines.push('        return map')
  lines.push('    }()')
  lines.push('')
  lines.push('    static func normalize(_ raw: String) -> String {')
  lines.push('        var id = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()')
  lines.push('        if let slash = id.lastIndex(of: "/") { id = String(id[id.index(after: slash)...]) }')
  lines.push('        id = id.replacingOccurrences(of: #"\\.(gguf|safetensors|bin|mlx)$"#, with: "", options: .regularExpression)')
  lines.push('        id = id.replacingOccurrences(of: #":latest$"#, with: "", options: .regularExpression)')
  lines.push('        id = id.replacingOccurrences(of: ":", with: "-")')
  lines.push('        var previous = ""')
  lines.push('        while previous != id {')
  lines.push('            previous = id')
  lines.push('            id = id.replacingOccurrences(of: #"[-_](?:(?:ud|imatrix)[-_])?(?:iq\\d(?:_[a-z0-9]+)*|q\\d(?:_[a-z0-9]+)*|f16|bf16|fp16|4bit|8bit)$"#, with: "", options: .regularExpression)')
  lines.push('            id = id.replacingOccurrences(of: #"-(gguf|mlx|safetensors|instruct|it)$"#, with: "", options: .regularExpression)')
  lines.push('            id = id.replacingOccurrences(of: #"-20\\d{2}[-_]?\\d{2}[-_]?\\d{2}$"#, with: "", options: .regularExpression)')
  lines.push('        }')
  lines.push('        id = id.replacingOccurrences(of: #"^gemma(\\d)"#, with: "gemma-$1", options: .regularExpression)')
  lines.push('        id = id.replacingOccurrences(of: #"^llama(\\d)"#, with: "llama-$1", options: .regularExpression)')
  lines.push('        return id')
  lines.push('    }')
  lines.push('')
  lines.push('    static func lookup(_ raw: String) -> Entry? {')
  lines.push('        let id = normalize(raw)')
  lines.push('        guard !id.isEmpty else { return nil }')
  lines.push('        if let exact = exactIndex[id] { return exact }')
  lines.push('        // Tolerate a tag suffix not in the alias table (e.g. `qwen3:8b` -> `qwen3-8b`).')
  lines.push('        let stripped = id.replacingOccurrences(of: #"-[a-z0-9]+$"#, with: "", options: .regularExpression)')
  lines.push('        return stripped == id ? nil : exactIndex[stripped]')
  lines.push('    }')
  lines.push('}')
  lines.push('')
  return lines.join('\n')
}

const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'))
const errors = validateCatalog(catalog)
if (errors.length > 0) {
  console.error(`model-catalog FAIL (${errors.length}):`)
  for (const error of errors) console.error(`  - ${error}`)
  process.exit(1)
}
const expected = renderSwift(catalog)
if (check) {
  if (!existsSync(swiftPath)) {
    console.error(`model-catalog FAIL: ${swiftPath} is missing; run npm run catalog:gen`)
    process.exit(1)
  }
  const actual = readFileSync(swiftPath, 'utf8')
  if (actual !== expected) {
    console.error(`model-catalog FAIL: ${swiftPath} is stale; run npm run catalog:gen`)
    process.exit(1)
  }
  console.log(`model-catalog OK: ${catalog.models.length} models · schema v${catalog.schemaVersion} · version ${catalog.version}`)
  process.exit(0)
}
writeFileSync(swiftPath, expected)
console.log(`model-catalog GENERATED: ${catalog.models.length} models -> ${swiftPath}`)
