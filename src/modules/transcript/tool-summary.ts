// Claude-style work summaries for a run of tool blocks: "Edited notes.txt, ran 2
// commands +10 −29 ›" — concise, concrete, no raw tool names, no durations or step counts.
import type { ToolBlock, TranscriptBlock } from './blocks'
import { deriveFileChanges } from './file-changes'

export interface ToolRunSummary {
  text: string
  additions: number
  deletions: number
  failures: number
  active: boolean
}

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

function fileOf(block: ToolBlock): string | undefined {
  const args = parseArgs(block.arguments)
  const raw = typeof args?.path === 'string' && args.path.trim() ? args.path : block.mutatedPaths?.[0]
  if (!raw) return undefined
  const clean = raw.trim().replace(/^\.\//, '').replace(/\\/g, '/')
  const parts = clean.split('/').filter(Boolean)
  return parts[parts.length - 1] ?? clean
}

interface Chunk {
  key: string
  paths: string[]
  count: number
}

function pushPath(chunks: Chunk[], key: string, path: string | undefined): void {
  let chunk = chunks.find((entry) => entry.key === key)
  if (!chunk) {
    chunk = { key, paths: [], count: 0 }
    chunks.push(chunk)
  }
  if (path && !chunk.paths.includes(path)) chunk.paths.push(path)
}

function pushCount(chunks: Chunk[], key: string, count = 1): void {
  let chunk = chunks.find((entry) => entry.key === key)
  if (!chunk) {
    chunk = { key, paths: [], count: 0 }
    chunks.push(chunk)
  }
  chunk.count += count
}

function filesLabel(paths: string[], verb: string): string {
  if (paths.length === 0) return verb
  if (paths.length === 1) return `${verb} ${paths[0]}`
  if (paths.length === 2) return `${verb} ${paths[0]} and ${paths[1]}`
  return `${verb} ${paths.length} files`
}

function chunkText(chunk: Chunk): string {
  switch (chunk.key) {
    case 'read':
      return filesLabel(chunk.paths, 'read')
    case 'write':
      return filesLabel(chunk.paths, 'created')
    case 'edit':
      return filesLabel(chunk.paths, 'edited')
    case 'delete':
      return filesLabel(chunk.paths, 'deleted')
    case 'move':
      return filesLabel(chunk.paths, 'moved')
    case 'list':
      return 'listed files'
    case 'search':
      return 'searched the project'
    case 'command':
      return `ran ${chunk.count} ${chunk.count === 1 ? 'command' : 'commands'}`
    case 'web':
      return 'searched the web'
    case 'browser':
      return 'used the browser'
    case 'computer':
      return 'used your computer'
    case 'plan':
      return 'updated the plan'
    case 'helper':
      return 'asked a helper'
    default:
      return 'used a tool'
  }
}

export function summarizeToolRun(tools: ToolBlock[]): ToolRunSummary {
  const chunks: Chunk[] = []
  let failures = 0
  let active = false
  for (const block of tools) {
    if (block.state === 'running') active = true
    if (block.state === 'error' || block.isError === true) failures += 1
    switch (block.name) {
      case 'read_file':
        pushPath(chunks, 'read', fileOf(block))
        break
      case 'write_file':
        pushPath(chunks, 'write', fileOf(block))
        break
      case 'edit_file':
      case 'apply_patch': {
        const paths = block.mutatedPaths?.length
          ? block.mutatedPaths.map((path) => path.split('/').filter(Boolean).pop() ?? path)
          : [fileOf(block)]
        for (const path of paths) pushPath(chunks, 'edit', path)
        break
      }
      case 'delete_file':
        pushPath(chunks, 'delete', fileOf(block))
        break
      case 'move_file':
        pushPath(chunks, 'move', fileOf(block))
        break
      case 'list_directory':
        pushCount(chunks, 'list')
        break
      case 'grep_code':
      case 'grep':
      case 'glob_files':
      case 'glob':
      case 'find_symbol':
      case 'search':
      case 'search_sessions':
      case 'read_session_context':
      case 'load_skill':
        pushCount(chunks, 'search')
        break
      case 'run_shell':
      case 'execute_code':
        pushCount(chunks, 'command')
        break
      case 'web_search':
      case 'web_fetch':
      case 'fetch_url':
      case 'apple_docs':
      case 'fetch_rss':
        pushCount(chunks, 'web')
        break
      case 'create_plan':
      case 'update_todo':
      case 'revise_plan':
      case 'enter_plan_mode':
      case 'exit_plan_mode':
        pushCount(chunks, 'plan')
        break
      case 'task':
        pushCount(chunks, 'helper')
        break
      default:
        if (block.name.startsWith('browser_')) pushCount(chunks, 'browser')
        else if (block.name.startsWith('cua_driver__') || block.name === 'computer') pushCount(chunks, 'computer')
        else pushCount(chunks, 'other')
    }
  }
  const parts = chunks.map(chunkText)
  let text = parts.join(', ')
  if (text) text = text[0]!.toUpperCase() + text.slice(1)
  const changes = deriveFileChanges(tools as TranscriptBlock[])
  const additions = changes.reduce((sum, change) => sum + change.additions, 0)
  const deletions = changes.reduce((sum, change) => sum + change.deletions, 0)
  return { text: text || 'Used tools', additions, deletions, failures, active }
}
