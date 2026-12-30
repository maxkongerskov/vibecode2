// Slash commands and reusable Markdown command templates for the composer.
// Built-ins drive existing desk actions; custom commands come from project `.vibecoder/
// commands/*.md` (and compatible `.claude/commands`, `.opencode/commands`) or the store's
// global `commands/` folder via main IPC.

export type SlashCommandSource = 'builtin' | 'project' | 'user' | 'plugin'

export interface SlashCommand {
  /** Canonical command name without the leading slash. */
  name: string
  description: string
  /** Placeholder shown after the command, e.g. `off|low|medium|high|max`. */
  args?: string
  source: SlashCommandSource
  /** Bundle id for commands supplied by a declarative plugin. */
  plugin?: string
  /** Markdown template for custom commands; expanded with `$ARGUMENTS`. */
  template?: string
}

export const BUILTIN_COMMANDS: readonly SlashCommand[] = [
  {
    name: 'compact',
    description: 'Compact older context, keeping recent turns',
    args: '[focus]',
    source: 'builtin'
  },
  { name: 'undo', description: 'Restore files from the last turn checkpoint', source: 'builtin' },
  { name: 'rewind', description: 'Alias of /undo — restore the last turn checkpoint', source: 'builtin' },
  { name: 'plan', description: 'Switch to Plan only (read-only)', source: 'builtin' },
  { name: 'ask', description: 'Switch to Ask for approval', source: 'builtin' },
  { name: 'approve', description: 'Switch to Approve for me', source: 'builtin' },
  { name: 'auto', description: 'Switch to Run automatically', source: 'builtin' },
  { name: 'full', description: 'Switch to Full access — sandbox off', source: 'builtin' },
  { name: 'build', description: 'Switch to Ask for approval', source: 'builtin' },
  { name: 'edit', description: 'Switch to Approve for me', source: 'builtin' },
  { name: 'yolo', description: 'Switch to Full access — sandbox off', source: 'builtin' },
  {
    name: 'think',
    description: 'Set thinking effort',
    args: 'off|low|medium|high|max',
    source: 'builtin'
  },
  {
    name: 'verbose',
    description: 'Set transcript verbosity',
    args: 'quiet|standard|verbose',
    source: 'builtin'
  },
  { name: 'focus', description: 'Toggle Focus mode', source: 'builtin' },
  {
    name: 'model',
    description: 'Switch to another local model',
    args: '<model id or name>',
    source: 'builtin'
  },
  { name: 'stop', description: 'Stop the active turn', source: 'builtin' },
  {
    name: 'goal',
    description: 'Set an objective and work until it is met',
    args: '<objective>',
    source: 'builtin',
    template:
      'Goal for this session: $ARGUMENTS\n\nWork toward this goal across turns until it is demonstrably achieved. Before finishing, state the evidence that proves the goal is met; if blocked, explain exactly what is needed.'
  },
  {
    name: 'loop',
    description: 'Run a recurring prompt on a schedule',
    args: '<prompt>',
    source: 'builtin',
    template:
      'Create a local automation for this recurring task (while VibeCode2 is open): $ARGUMENTS\n\nIf a scheduled task cannot be created directly, tell the user the exact Settings → Automations entry to add (name, prompt and cadence).'
  },
  {
    name: 'init',
    description: 'Draft or improve AGENTS.md for this repository',
    args: '[extra instructions]',
    source: 'builtin',
    template:
      'Inspect this repository and create or improve AGENTS.md with concise, project-specific guidance: build/lint/test commands, architecture that is not obvious from filenames, conventions, and operational gotchas. Preserve useful existing content and update it in place rather than replacing it blindly. Do not make unrelated changes.\n\n$ARGUMENTS'
  },
  {
    name: 'commit',
    description: 'Review changes and commit them with a clear message',
    args: '[message]',
    source: 'builtin',
    template:
      'Review the current changes and commit them on the current branch with a clear, concise message that explains why. Do not push yet. If $ARGUMENTS is provided, use it as the commit message.\n\n$ARGUMENTS'
  },
  {
    name: 'pr',
    description: 'Push the branch and open a pull request',
    args: '[title]',
    source: 'builtin',
    template:
      'Review the branch changes, make sure checks pass, push the branch and open a draft pull request with a clear title and summary of the changes and tests. Use the create_pull_request tool.\n\n$ARGUMENTS'
  },
  {
    name: 'verify',
    description: 'Run tests, lint and typecheck and fix failures',
    args: '[command or scope]',
    source: 'builtin',
    template:
      'Verify the current changes: discover and run the relevant tests, typecheck, lint and build commands for this repository. Fix failures caused by your changes, then re-run the checks until they pass. Report the exact commands and results. Do not make unrelated changes.\n\n$ARGUMENTS'
  },
  {
    name: 'review',
    description: 'Review current changes for bugs and risks',
    args: '[focus]',
    source: 'builtin',
    template:
      'Review the current working-tree changes (including untracked files) for correctness bugs, security issues, regressions and missing tests. Report findings grouped by severity with file and line references, then suggest concrete fixes. Do not modify files yet.\n\n$ARGUMENTS'
  }
]

const COMMAND_RE = /^\/([A-Za-z0-9][A-Za-z0-9_-]*)(?:\s+([\s\S]*))?$/

export interface ParsedSlashCommand {
  name: string
  args: string
}

/** Parse a submitted draft as `/name args…`; returns null when it is not a slash command. */
export function parseSlashCommand(text: string): ParsedSlashCommand | null {
  const match = COMMAND_RE.exec(text.trim())
  if (!match) return null
  return { name: match[1]!.toLowerCase(), args: (match[2] ?? '').trim() }
}

/** The command token being typed (`/co` → `co`) while the caret is still in the command name. */
export function slashQuery(value: string): string | null {
  if (!value.startsWith('/') || value.includes('\n')) return null
  const token = value.slice(1)
  if (/\s/.test(token)) return null
  return token.toLowerCase()
}

/** Filter the command menu by command-name prefix (empty query lists everything). */
export function matchingCommands(commands: readonly SlashCommand[], query: string): SlashCommand[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...commands]
  return commands.filter((command) => command.name.toLowerCase().startsWith(needle))
}

/** Case-insensitive lookup of a slash command by its canonical name. */
export function findCommand(commands: readonly SlashCommand[], name: string): SlashCommand | null {
  const needle = name.toLowerCase()
  return commands.find((command) => command.name.toLowerCase() === needle) ?? null
}

/** Expand a custom Markdown command template with the user's arguments. */
export function expandCommandTemplate(template: string, args: string): string {
  const trimmed = args.trim()
  if (template.includes('$ARGUMENTS')) return template.replaceAll('$ARGUMENTS', trimmed).trim()
  if (!trimmed) return template.trim()
  return `${template.trim()}\n\n${trimmed}`
}

export const OFFERED_SLASH_COMMANDS = BUILTIN_COMMANDS
