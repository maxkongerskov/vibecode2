// Pure helpers for the cross-agent benchmark. Keeping parsing/rendering here lets tests cover
// agent selection, OpenCode JSON stream parsing, config generation and comparison reports
// without spawning processes or touching the network.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const DEFAULT_AGENTS = ['vibecode2', 'opencode']
export const KNOWN_AGENTS = ['vibecode2', 'opencode', 'codex', 'claude']
export const OPENCODE_PROVIDER_ID = 'vibecode2bench'

/** Parse `--agents a,b` / VIBECODE2_CROSS_AGENTS; default is VibeCode2 and OpenCode. */
export function parseAgentList(raw) {
  const tokens = String(raw ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean)
  const agents = tokens.length > 0 ? [...new Set(tokens)] : [...DEFAULT_AGENTS]
  const unknown = agents.filter((agent) => !KNOWN_AGENTS.includes(agent))
  if (unknown.length > 0) {
    throw new Error(`unknown agent(s): ${unknown.join(', ')}; expected one of ${KNOWN_AGENTS.join(', ')}`)
  }
  return agents
}

/**
 * OpenCode user config in a disposable home outside the task workspace.
 * Uses an isolated provider ID so the run never collides with user-wide OpenCode config.
 */
export function opencodeProviderConfig(config) {
  const modelConfig = {
    capabilities: { tools: true, input: ['text'], output: ['text'] }
  }
  if (config.contextLength) modelConfig.limit = { context: config.contextLength }
  const settings = { baseURL: config.baseURL }
  if (config.apiKey) settings.apiKey = config.apiKey
  return {
    providers: {
      [OPENCODE_PROVIDER_ID]: {
        name: 'VibeCode2 Benchmark',
        package: '@opencode/ai/providers/openai-compatible',
        settings,
        models: { [config.model]: modelConfig }
      }
    }
  }
}

/** CLI args for one OpenCode run. `--title` skips the extra title-generation request. */
export function opencodeArgs({ config, task }) {
  return [
    'run',
    '--standalone',
    '--format',
    'json',
    ...(task.approvalPolicy === 'deny' || task.permission === 'plan' ? [] : ['--auto']),
    '--title',
    `cross-agent-${task.id}`,
    ...(task.permission === 'plan' ? ['--agent', 'plan'] : []),
    '--model',
    `${OPENCODE_PROVIDER_ID}/${config.model}`,
    task.prompt
  ]
}

/** Parse OpenCode `--format json` NDJSON into text/steps/tool metrics. */
export function parseOpencodeJson(stdout) {
  let assistantText = ''
  const assistantMessages = []
  let steps = 0
  let toolCalls = 0
  let toolErrors = 0
  let finishReason = ''
  let tokensInput = 0
  let tokensOutput = 0
  const toolResults = []
  const runs = []
  const errors = []
  for (const line of String(stdout ?? '').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    let event
    try {
      event = JSON.parse(trimmed)
    } catch {
      continue
    }
    const part = event.part ?? {}
    if (event.type === 'text' && typeof part.text === 'string') {
      assistantText += part.text
    } else if (event.type === 'step_start') {
      steps += 1
      if (assistantText) assistantMessages.push(assistantText)
      assistantText = ''
      finishReason = ''
    } else if (event.type === 'step_finish') {
      if (typeof part.reason === 'string' && part.reason) finishReason = part.reason
      if (part.tokens && typeof part.tokens === 'object') {
        tokensInput += Number(part.tokens.input) || 0
        tokensOutput += Number(part.tokens.output) || 0
      }
    } else if (event.type === 'tool_use' || part.type === 'tool') {
      const state = part.state ?? {}
      const output = state.output ?? state.error ?? state.content ?? ''
      if (assistantText) assistantMessages.push(assistantText)
      assistantText = ''
      toolCalls += 1
      const exitCode = state.metadata?.exit ?? state.metadata?.exitCode
      const failed = state.status === 'error' || state.error || (exitCode != null && exitCode !== 0)
      if (failed) toolErrors += 1
      if (!failed && ['edit', 'write', 'apply_patch', 'multiedit'].includes(part.tool)) {
        for (const run of runs) run.superseded = true
      }
      if (part.tool === 'bash' && typeof state.input?.command === 'string') {
        const foreground = !state.input.background && !state.metadata?.background && !state.metadata?.backgroundTaskId
        runs.push({ command: state.input.command, output: String(output), exitCode,
          ok: foreground && state.status === 'completed' && !failed && exitCode === 0 })
      }
      if (typeof output === 'string' && output) toolResults.push(output)
    } else if (event.type === 'error' || event.error) {
      errors.push(typeof event.error === 'string' ? event.error : event.error?.message ?? 'error')
    }
  }
  return {
    assistantText: assistantText.trim(),
    assistantMessages,
    steps,
    toolCalls,
    toolErrors,
    toolResults,
    runs,
    finishReason,
    tokensInput,
    tokensOutput,
    errors
  }
}

/** Locate the OpenCode CLI (explicit env override, common install paths, then PATH). */
export function findOpencodeBinary(env = process.env) {
  const explicit = env.VIBECODE2_OPENCODE_BIN
  if (explicit) return existsSync(explicit) ? explicit : null
  const home = env.HOME || homedir()
  for (const candidate of [
    join(home, '.opencode', 'bin', 'opencode'),
    '/opt/homebrew/bin/opencode',
    '/usr/local/bin/opencode'
  ]) {
    if (existsSync(candidate)) return candidate
  }
  try {
    const found = execFileSync('which', ['opencode'], { encoding: 'utf8', env }).trim()
    if (found && existsSync(found)) return found
  } catch {
    // Not installed — caller reports a clear error or skips the integration test.
  }
  return null
}

/** Optional Codex CLI adapter (requires VIBECODE2_CODEX_BIN or codex on PATH). */
export function findCodexBinary(env = process.env) {
  const explicit = env.VIBECODE2_CODEX_BIN
  if (explicit) return existsSync(explicit) ? explicit : null
  return findCliBinary('codex', env, [join(env.HOME || homedir(), '.local', 'bin', 'codex'), '/opt/homebrew/bin/codex', '/usr/local/bin/codex'])
}

/** Optional Claude Code CLI adapter (requires VIBECODE2_CLAUDE_BIN or claude on PATH). */
export function findClaudeBinary(env = process.env) {
  const explicit = env.VIBECODE2_CLAUDE_BIN
  if (explicit) return existsSync(explicit) ? explicit : null
  return findCliBinary('claude', env, [
    join(env.HOME || homedir(), '.local', 'bin', 'claude'),
    join(env.HOME || homedir(), '.claude', 'local', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude'
  ])
}

function findCliBinary(name, env, candidates) {
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate
  }
  try {
    const found = execFileSync('which', [name], { encoding: 'utf8', env }).trim()
    if (found && existsSync(found)) return found
  } catch {
    // Not installed.
  }
  return null
}

export function codexArgs({ config, task }) {
  const sandbox = task.permission === 'plan' ? 'read-only' : task.approvalPolicy === 'deny' ? 'read-only' : 'workspace-write'
  return [
    'exec',
    '--skip-git-repo-check',
    '--json',
    '--sandbox',
    sandbox,
    '--model',
    config.model,
    task.prompt
  ]
}

export function claudeArgs({ config, task }) {
  const mode = task.permission === 'plan' ? 'plan' : task.permission === 'build' || task.approvalPolicy === 'deny' ? 'default' : 'acceptEdits'
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--permission-mode',
    mode
  ]
  // In noninteractive print mode Claude Code denies Bash under acceptEdits
  // unless the benchmark's sandboxed shell/edit tools are explicitly allowed.
  // Plan/deny tasks stay read-only without tool auto-approval.
  if (task.permission !== 'plan' && task.approvalPolicy !== 'deny') {
    args.push('--allowedTools', 'Bash,Read,Edit,Write,Glob,Grep')
  }
  args.push('--model', config.model, task.prompt)
  return args
}

/** Parse Codex `exec --json` NDJSON into the shared agent-metrics shape. */
export function parseCodexJson(stdout) {
  let assistantText = ''
  const assistantMessages = []
  let steps = 0
  let toolCalls = 0
  let toolErrors = 0
  const toolResults = []
  const runs = []
  const commands = new Map()
  const errors = []
  let finishReason = ''
  let tokensInput = 0
  let tokensOutput = 0
  for (const line of String(stdout ?? '').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    let event
    try {
      event = JSON.parse(trimmed)
    } catch {
      continue
    }
    const item = event.item ?? event.msg ?? {}
    if (event.type === 'item.started') {
      steps += 1
      if (item.type === 'command_execution' && item.id) commands.set(item.id, item)
    }
    if (event.type === 'item.completed') {
      const itemType = item.type ?? item.item_type ?? ''
      if (itemType === 'agent_message' || itemType === 'assistant_message') {
        const text = item.text ?? item.content ?? ''
        assistantText = typeof text === 'string' ? text : ''
        if (assistantText) assistantMessages.push(assistantText)
      } else if (itemType === 'command_execution' || itemType === 'mcp_tool_call' || itemType === 'file_change') {
        assistantText = ''
        toolCalls += 1
        const output = item.aggregated_output ?? item.output ?? item.result ?? ''
        if (typeof output === 'string' && output) toolResults.push(output)
        const failed = item.status === 'failed' || item.is_error === true || (typeof item.exit_code === 'number' && item.exit_code !== 0)
        if (failed) toolErrors += 1
        if (!failed && itemType === 'file_change') for (const run of runs) run.superseded = true
        const started = commands.get(item.id)
        commands.delete(item.id)
        const command = item.command ?? started?.command
        if (itemType === 'command_execution' && typeof command === 'string') {
          const foreground = !started?.background && !item.background && !item.interrupted
          runs.push({ command, output: String(output), exitCode: item.exit_code,
            ok: foreground && item.status === 'completed' && item.exit_code === 0 && !failed })
        }
      }
    }
    if (event.type === 'turn.completed') {
      const usage = event.usage ?? event.turn?.usage ?? {}
      tokensInput += Number(usage.input_tokens ?? usage.prompt_tokens) || 0
      tokensOutput += Number(usage.output_tokens ?? usage.completion_tokens) || 0
      finishReason = event.turn?.status ?? event.status ?? 'stop'
    }
    if (event.type === 'turn.failed' || event.type === 'error') {
      errors.push(event.error?.message ?? event.message ?? event.error ?? 'codex error')
      finishReason = 'error'
    }
  }
  return { assistantText: assistantText.trim(), assistantMessages, steps, toolCalls, toolErrors, toolResults, runs, finishReason, tokensInput, tokensOutput, errors }
}

/** Parse Claude Code `--output-format stream-json` NDJSON into the shared metrics shape. */
export function parseClaudeJson(stdout) {
  let assistantText = ''
  const assistantMessages = []
  let steps = 0
  let toolCalls = 0
  let toolErrors = 0
  const toolResults = []
  const runs = []
  const commands = new Map()
  const edits = new Set()
  const errors = []
  let finishReason = ''
  let tokensInput = 0
  let tokensOutput = 0
  for (const line of String(stdout ?? '').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    let event
    try {
      event = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (event.type === 'assistant') {
      steps += 1
      assistantText = ''
      const content = event.message?.content ?? []
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type === 'text' && typeof block.text === 'string') {
            assistantText += (assistantText ? '\n' : '') + block.text
          } else if (block?.type === 'tool_use') {
            toolCalls += 1
            if (block.name === 'Bash' && block.id && typeof block.input?.command === 'string') {
              commands.set(block.id, block.input)
            }
            if (block.id && ['Write', 'Edit', 'MultiEdit'].includes(block.name)) edits.add(block.id)
          }
        }
      }
      if (assistantText) assistantMessages.push(assistantText)
      const usage = event.message?.usage ?? {}
      tokensInput += Number(usage.input_tokens) || 0
      tokensOutput += Number(usage.output_tokens) || 0
    } else if (event.type === 'user') {
      const content = event.message?.content ?? []
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type === 'tool_result') {
            assistantText = ''
            const value = typeof block.content === 'string' ? block.content : JSON.stringify(block.content ?? '')
            if (value) toolResults.push(value)
            if (block.is_error === true) toolErrors += 1
            if (edits.delete(block.tool_use_id) && !block.is_error) for (const run of runs) run.superseded = true
            const input = commands.get(block.tool_use_id)
            if (input) {
              const result = event.tool_use_result
              const exitCode = result?.exitCode ?? result?.exit_code
              const ok = block.is_error !== true && !input.run_in_background && !result?.interrupted && !result?.backgroundTaskId && exitCode === 0
              runs.push({ command: input.command, output: String(result?.stdout ?? value), exitCode, ok })
              commands.delete(block.tool_use_id)
            }
          }
        }
      }
    } else if (event.type === 'result') {
      if (typeof event.result === 'string') assistantText = event.result
      finishReason = event.is_error ? 'error' : (event.subtype ?? '')
      if (event.stop_reason && event.stop_reason !== 'end_turn' && event.stop_reason !== 'stop_sequence') finishReason = event.stop_reason
      if (event.is_error) errors.push(typeof event.result === 'string' ? event.result : 'claude error')
      const usage = event.usage ?? {}
      // The result's usage is cumulative across assistant messages.
      tokensInput = Number(usage.input_tokens ?? tokensInput)
      tokensOutput = Number(usage.output_tokens ?? tokensOutput)
    } else if (event.type === 'error') {
      errors.push(event.error?.message ?? event.message ?? 'claude error')
      finishReason = 'error'
    }
  }
  return { assistantText: assistantText.trim(), assistantMessages, steps, toolCalls, toolErrors, toolResults, runs, finishReason, tokensInput, tokensOutput, errors }
}

export function summarizeAgentResults(results) {
  const total = results.length
  const passed = results.filter((result) => result.ok).length
  const average = (values) => (values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length)
  return {
    tasks: total,
    passed,
    failed: total - passed,
    successRate: total ? passed / total : 0,
    avgSteps: Number(average(results.map((result) => result.steps ?? 0)).toFixed(2)),
    avgWallMs: Math.round(average(results.map((result) => result.wallMs ?? 0))),
    toolCalls: results.reduce((sum, result) => sum + (result.toolCalls ?? 0), 0),
    toolErrors: results.reduce((sum, result) => sum + (result.toolErrors ?? 0), 0),
    tokensInput: results.reduce((sum, result) => sum + (result.tokensInput ?? 0), 0),
    tokensOutput: results.reduce((sum, result) => sum + (result.tokensOutput ?? 0), 0)
  }
}

export function headToHead(results, agents) {
  if (agents.length < 2) {
    return { tasksCompared: 0, bothPassed: 0, onlyFirst: 0, onlySecond: 0, bothFailed: 0 }
  }
  const first = agents[0]
  const second = agents[1]
  const keys = new Map()
  for (const result of results) {
    if (![first, second].includes(result.agent)) continue
    const key = `${result.id}#${result.attempt ?? 1}`
    const entry = keys.get(key) ?? {}
    if (entry[result.agent] !== undefined || typeof result.ok !== 'boolean') throw new Error(`duplicate or invalid attempt: ${key}`)
    entry[result.agent] = result.ok
    keys.set(key, entry)
  }
  let tasksCompared = 0
  let bothPassed = 0
  let onlyFirst = 0
  let onlySecond = 0
  let bothFailed = 0
  for (const entry of keys.values()) {
    if (entry[first] === undefined || entry[second] === undefined) throw new Error('missing matched attempt')
    tasksCompared += 1
    if (entry[first] && entry[second]) bothPassed += 1
    else if (entry[first]) onlyFirst += 1
    else if (entry[second]) onlySecond += 1
    else bothFailed += 1
  }
  return { tasksCompared, bothPassed, onlyFirst, onlySecond, bothFailed, first, second }
}

export function renderCrossAgentMarkdown(report) {
  const lines = [
    '# VibeCode2 cross-agent benchmark',
    '',
    `Mode: ${report.mode}`,
    `Revisions: VibeCode2 ${report.codeRevision ?? 'unknown'} · declared AgentCore ${report.agentCoreRevision ?? 'n/a'}`,
    `Target: ${report.target.backendKind} · ${report.target.baseURL} · model ${report.target.model}`,
    `Agents: ${report.agents.join(' vs ')}`,
    `Concurrency: ${report.configuration.concurrency ?? 'unknown'} · Family guidance enabled: ${report.configuration.familyGuidanceEnabled ?? 'unknown'} · Receipts: ${report.configuration.receipts ? 'saved' : 'summary only'}`,
    `Configuration: timeout ${report.configuration.timeoutMs}ms · context ${report.configuration.contextLength ?? 'model default'} · params ${report.configuration.parameterCountB ?? 'unset'} · repeats ${report.configuration.repeats ?? 1} · digest ${report.configuration.modelDigest ?? 'unset'} · quant ${report.configuration.quantization ?? 'unset'} · key ${report.configuration.apiKeyConfigured ? 'env' : 'none'}`,
    `Environment: ${report.environment.platform} ${report.environment.release} (${report.environment.arch}) · ${report.environment.cpu} · memory ${Math.round(report.environment.memoryBytes / (1024 ** 3))} GB`,
    '',
    '## Summary',
    '',
    '| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |',
    '|---|---:|---:|---:|---:|---:|---:|---:|'
  ]
  for (const agent of report.agents) {
    const summary = report.summary.byAgent[agent]
    lines.push(
      `| ${agent} | ${summary.tasks} | ${summary.passed} | ${(summary.successRate * 100).toFixed(1)}% | ${summary.avgWallMs}ms | ${summary.avgSteps} | ${summary.toolCalls} | ${summary.toolErrors} |`
    )
  }
  lines.push('', '## Head-to-head', '')
  const h2h = report.summary.headToHead
  if (report.agents.length < 2) {
    lines.push('Single-agent run (add a second agent for head-to-head comparison).')
  } else {
    lines.push(
      `Compared ${h2h.tasksCompared} matched attempt(s): both passed ${h2h.bothPassed} · only ${h2h.first} ${h2h.onlyFirst} · only ${h2h.second} ${h2h.onlySecond} · both failed ${h2h.bothFailed}.`,
      '',
      'The same fixture, task prompt, model request and attempt deadline apply. Protocols, permission modes and token accounting vary by adapter. Only VibeCode2 and OpenCode request the configured context window.'
    )
  }
  lines.push('', '## Results', '')
  const keys = new Map()
  for (const result of report.results) {
    const key = `${result.id}#${result.attempt ?? 1}`
    const entry = keys.get(key) ?? { id: result.id, attempt: result.attempt ?? 1, byAgent: {} }
    entry.byAgent[result.agent] = result
    keys.set(key, entry)
  }
  const agents = report.agents
  lines.push(`| Task | Attempt | ${agents.join(' | ')} |`, `|---|---:|${agents.map(() => '---').join('|')}|`)
  for (const entry of keys.values()) {
    const cells = agents.map((agent) => {
      const result = entry.byAgent[agent]
      if (!result) return '—'
      return result.ok ? `PASS (${result.wallMs}ms)` : `FAIL: ${String(result.detail ?? 'failed').slice(0, 160)}`
    })
    lines.push(`| ${entry.id} | ${entry.attempt} | ${cells.join(' | ')} |`)
  }
  lines.push('')
  return lines.join('\n')
}
