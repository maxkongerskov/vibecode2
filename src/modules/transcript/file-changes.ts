// Derives Claude-style inline file-change summaries from settled mutation tool
// results. The protocol carries mutatedPaths (plus the original tool arguments),
// so we can show the file card, +/- stats and an expandable diff without a new
// engine round-trip.
import type { ToolBlock, TranscriptBlock } from './blocks'
import { diffStats } from './highlight'

export interface FileChangeSummary {
  path: string
  turnId: string
  additions: number
  deletions: number
  diff: string
  created: boolean
}

const MUTATING_TOOLS = new Set([
  'write_file',
  'edit_file',
  'apply_patch',
  'delete_file',
  'move_file',
  'create_directory'
])

function parseArgs(raw: string | undefined): Record<string, unknown> | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function lineCount(text: string): number {
  if (text === '') return 0
  const trimmed = text.endsWith('\n') ? text.slice(0, -1) : text
  return trimmed === '' ? 0 : trimmed.split('\n').length
}

function cleanPath(raw: string): string {
  return raw.trim().replace(/^\.\//, '').replace(/\\/g, '/')
}

function unifiedFromWrite(path: string, content: string): string {
  const lines = content === '' ? [] : (content.endsWith('\n') ? content.slice(0, -1) : content).split('\n')
  return [
    '--- /dev/null',
    `+++ b/${path}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`)
  ].join('\n')
}

interface EditBlock {
  search: string
  replace: string
}

function parseEditFileBlocks(edits: string): EditBlock[] {
  const out: EditBlock[] = []
  let mode: 'idle' | 'search' | 'replace' = 'idle'
  let search: string[] = []
  let replace: string[] = []
  for (const line of edits.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^<{5,9}\s*SEARCH\s*$/.test(line)) {
      mode = 'search'
      search = []
      replace = []
      continue
    }
    if (mode === 'search' && /^={5,9}\s*$/.test(line)) {
      mode = 'replace'
      continue
    }
    if (mode === 'replace' && /^>{5,9}\s*REPLACE\s*$/.test(line)) {
      out.push({ search: search.join('\n'), replace: replace.join('\n') })
      mode = 'idle'
      continue
    }
    if (mode === 'search') search.push(line)
    else if (mode === 'replace') replace.push(line)
  }
  return out
}

function diffFromEditBlocks(path: string, blocks: EditBlock[]): { diff: string; additions: number; deletions: number; created: boolean } {
  const lines: string[] = [`--- a/${path}`, `+++ b/${path}`]
  let additions = 0
  let deletions = 0
  let created = blocks.length > 0
  for (const block of blocks) {
    if (block.search.trim() !== '') created = false
    const oldLines = block.search === '' ? [] : block.search.split('\n')
    const newLines = block.replace === '' ? [] : block.replace.split('\n')
    deletions += oldLines.length
    additions += newLines.length
    lines.push(`@@ -1,${oldLines.length} +1,${newLines.length} @@`)
    for (const line of oldLines) lines.push(`-${line}`)
    for (const line of newLines) lines.push(`+${line}`)
  }
  return { diff: lines.join('\n'), additions, deletions, created }
}

interface Accumulator {
  path: string
  turnId: string
  additions: number
  deletions: number
  diffs: string[]
  created: boolean
}

function collectTurnChanges(blocks: TranscriptBlock[]): Map<string, FileChangeSummary[]> {
  const byTurn = new Map<string, Map<string, Accumulator>>()
  const touch = (turnId: string, path: string): Accumulator => {
    let turn = byTurn.get(turnId)
    if (!turn) {
      turn = new Map()
      byTurn.set(turnId, turn)
    }
    const key = cleanPath(path)
    let entry = turn.get(key)
    if (!entry) {
      entry = { path: key, turnId, additions: 0, deletions: 0, diffs: [], created: true }
      turn.set(key, entry)
    }
    return entry
  }
  const apply = (
    turnId: string,
    path: string,
    additions: number,
    deletions: number,
    diff: string | undefined,
    created: boolean
  ): void => {
    const entry = touch(turnId, path)
    entry.additions += additions
    entry.deletions += deletions
    if (!created) entry.created = false
    if (diff && diff.trim() && !entry.diffs.includes(diff)) entry.diffs.push(diff)
  }

  for (const raw of blocks) {
    if (raw.kind !== 'tool') continue
    const block = raw as ToolBlock
    if (block.state !== 'ok' || block.isError === true || !block.mutatedPaths || block.mutatedPaths.length === 0) continue
    if (!MUTATING_TOOLS.has(block.name)) continue
    const args = parseArgs(block.arguments)
    const argPath = typeof args?.path === 'string' && args.path.trim() ? cleanPath(args.path) : null
    const paths = block.mutatedPaths.map(cleanPath).filter((path) => path !== '')
    if (paths.length === 0 && argPath) paths.push(argPath)

    if (block.name === 'write_file') {
      const content = typeof args?.content === 'string' ? args.content : ''
      const path = paths[0] ?? argPath ?? 'file'
      apply(block.turnId, path, lineCount(content), 0, unifiedFromWrite(path, content), true)
      continue
    }
    if (block.name === 'edit_file') {
      const edits = typeof args?.edits === 'string' ? args.edits : ''
      const path = paths[0] ?? argPath ?? 'file'
      const parsed = parseEditFileBlocks(edits)
      if (parsed.length > 0) {
        const result = diffFromEditBlocks(path, parsed)
        apply(block.turnId, path, result.additions, result.deletions, result.diff, result.created)
      } else {
        touch(block.turnId, path)
      }
      continue
    }
    if (block.name === 'apply_patch') {
      const patch = typeof args?.patch === 'string' ? args.patch : ''
      const stats = diffStats(patch)
      const pathsFromPatch = paths.length > 0 ? paths : argPath ? [argPath] : []
      for (const path of pathsFromPatch) {
        apply(block.turnId, path, stats.additions, stats.deletions, pathsFromPatch.length === 1 ? patch : undefined, false)
      }
      continue
    }
    for (const path of paths) touch(block.turnId, path)
  }

  const result = new Map<string, FileChangeSummary[]>()
  for (const [turnId, entries] of byTurn) {
    result.set(
      turnId,
      [...entries.values()].map((entry) => ({
        path: entry.path,
        turnId: entry.turnId,
        additions: entry.additions,
        deletions: entry.deletions,
        diff: entry.diffs.join('\n'),
        created: entry.created && entry.deletions === 0
      }))
    )
  }
  return result
}

/** Summarise settled file mutations for one turn, grouped per file. */
export function deriveTurnFileChanges(blocks: TranscriptBlock[], turnId: string): FileChangeSummary[] {
  return collectTurnChanges(blocks).get(turnId) ?? []
}

/** One scan for every turn (used by the chat view model). */
export function deriveAllTurnFileChanges(blocks: TranscriptBlock[]): Map<string, FileChangeSummary[]> {
  return collectTurnChanges(blocks)
}

export function deriveFileChanges(blocks: TranscriptBlock[]): FileChangeSummary[] {
  return [...collectTurnChanges(blocks).values()].flat()
}
