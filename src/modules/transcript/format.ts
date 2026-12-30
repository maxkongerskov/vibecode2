// Small pure formatters shared by the transcript rows and the Phase 4 instrument.

/** Human duration for a finished turn or a tool call: "0.4 s", "3.2 s", "1m 12s". */
export function formatDuration(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms)) return undefined
  const clamped = Math.max(0, ms)
  if (clamped < 60_000) {
    const seconds = clamped / 1000
    return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`
  }
  const totalSeconds = Math.round(clamped / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}m ${seconds.toString().padStart(2, '0')}s`
}

/** "Thinking · 4.2 s" style duration from the protocol's float seconds. */
export function formatSeconds(seconds: number | undefined): string | undefined {
  if (seconds === undefined || !Number.isFinite(seconds)) return undefined
  return `${Math.max(0, seconds).toFixed(1)} s`
}

/** Token counts: exact below 10k, compact above ("12.4k"). */
export function formatTokens(count: number | undefined): string {
  if (count === undefined || !Number.isFinite(count)) return '0'
  if (Math.abs(count) < 10_000) return Math.round(count).toLocaleString('en-US')
  return `${(count / 1000).toFixed(1)}k`
}

/** Clock time for a user row: "14:05" from an ISO timestamp. */
export function formatClock(timestamp: string | undefined): string | undefined {
  if (!timestamp) return undefined
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

/**
 * One-line argument summary for a tool card header. Parses the JSON arguments the
 * engine sends and pulls the field a person scans for (path, command, pattern, query).
 */
export function summarizeToolArgs(name: string, rawArguments: string | undefined): string | undefined {
  if (!rawArguments) return undefined
  let parsed: Record<string, unknown> | undefined
  try {
    const value = JSON.parse(rawArguments) as unknown
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) parsed = value as Record<string, unknown>
  } catch {
    // Some tools stream partial JSON; show the raw text, clipped.
    return clip(rawArguments, 72)
  }
  if (!parsed) return clip(rawArguments, 72)
  const preferred: Record<string, string[]> = {
    run_shell: ['command'],
    read_file: ['path'],
    write_file: ['path'],
    edit_file: ['path'],
    list_directory: ['path'],
    grep: ['pattern', 'path'],
    glob: ['pattern', 'path'],
    search: ['query', 'pattern'],
    ask_user: ['question'],
    web_fetch: ['url'],
    create_plan: ['title'],
    update_plan: ['title']
  }
  const keys = preferred[name] ?? ['path', 'command', 'pattern', 'query', 'url', 'title']
  for (const key of keys) {
    const value = parsed[key]
    if (typeof value === 'string' && value.trim() !== '') return clip(value, 72)
  }
  const first = Object.values(parsed).find((value) => typeof value === 'string' && value.trim() !== '')
  if (typeof first === 'string') return clip(first, 72)
  return undefined
}

function clip(text: string, max: number): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine
}

/** Pretty-print JSON arguments for the expanded tool body (falls back to raw text). */
export function prettyArguments(rawArguments: string | undefined): string | undefined {
  if (!rawArguments) return undefined
  try {
    return JSON.stringify(JSON.parse(rawArguments), null, 2)
  } catch {
    return rawArguments
  }
}

/**
 * Engine refusals can arrive with the same lead-in twice — AgentCore prefixes the
 * approval error and then prefixes the tool result with it again. Show it once.
 */
export function tidyEngineText(text: string | undefined): string | undefined {
  if (!text) return text
  let out = text
  // Collapse `Denied: Denied: …` and `A: A: B:` runs down to one lead-in each.
  while (out !== (out = out.replace(/([A-Za-z][A-Za-z '’-]{0,40}: ?)\1+/g, '$1'))) {
    // keep folding while a lead-in repeats
  }
  return out
}


/** Plain-language label for a tool action — the default assistant transcript hides raw tool names. */
export function friendlyToolLabel(name: string, isError = false): string {
  if (isError) return 'Something went wrong — VibeCode2 is checking what happened'
  if (name === 'read_file' || name === 'list_directory' || name === 'glob_files' || name === 'grep_code' || name === 'find_symbol' || name === 'read_session_context' || name === 'search_sessions' || name === 'load_skill') {
    return 'Looking through your project'
  }
  if (name === 'write_file' || name === 'edit_file' || name === 'apply_patch' || name === 'delete_file' || name === 'move_file' || name === 'create_directory') {
    return 'Updating your files'
  }
  if (name === 'run_shell' || name === 'execute_code') return 'Working on your project'
  if (name === 'project_diagnostics' || name === 'xcode_build' || name === 'xcode_project_editor') return 'Checking everything still works'
  if (name === 'web_search' || name === 'fetch_url' || name === 'apple_docs' || name === 'fetch_rss') return 'Researching online'
  if (name === 'task') return 'Asking a helper to look into it'
  if (name.startsWith('browser_')) return 'Using the web'
  if (name.startsWith('cua_') || name === 'computer') return 'Using your computer'
  if (name === 'create_plan' || name === 'update_todo' || name === 'revise_plan' || name === 'enter_plan_mode' || name === 'exit_plan_mode') return 'Planning the work'
  if (name === 'ask_user') return 'Asking you a question'
  if (name === 'git_status' || name === 'git_diff' || name === 'git_commit' || name === 'create_pull_request') return 'Saving your work'
  if (name === 'update_todo') return 'Keeping track of the steps'
  return 'Working on it'
}

/** Plain-language explanation for an approval request. */
export function friendlyApprovalPrompt(toolName: string): string {
  if (toolName === 'run_shell' || toolName === 'execute_code') return 'VibeCode2 wants to run a command on this Mac to do that.'
  if (toolName === 'write_file' || toolName === 'edit_file' || toolName === 'apply_patch' || toolName === 'delete_file' || toolName === 'move_file' || toolName === 'create_directory') {
    return 'VibeCode2 wants to change files in your project.'
  }
  if (toolName === 'fetch_url' || toolName === 'web_search' || toolName === 'browser_navigate' || toolName === 'browser_click' || toolName === 'browser_type') {
    return 'VibeCode2 wants to use the internet.'
  }
  if (toolName.startsWith('cua_') || toolName === 'screenshot' || toolName === 'click' || toolName === 'type' || toolName === 'scroll') {
    return 'VibeCode2 wants to use an app on your Mac.'
  }
  if (toolName === 'task') return 'VibeCode2 wants to ask a helper agent to work on part of this.'
  if (toolName.includes('mcp') || toolName.includes('__')) return 'VibeCode2 wants to use a connected tool.'
  return 'VibeCode2 needs your permission to continue.'
}
