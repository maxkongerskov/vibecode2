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
