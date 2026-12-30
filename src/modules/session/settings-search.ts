// Searchable index of Settings groups and controls (calm, keyboard-friendly search).
// Pure so unit tests can assert discoverability of every group and key control without
// rendering Electron.
export type SettingsSearchGroup =
  | 'connection'
  | 'models'
  | 'tools'
  | 'hooks'
  | 'skills'
  | 'mcp'
  | 'agents'
  | 'automations'
  | 'remote'
  | 'plugins'
  | 'memory'
  | 'browser'
  | 'computer'
  | 'permissions'
  | 'appearance'
  | 'shortcuts'

export interface SettingSearchEntry {
  group: SettingsSearchGroup
  label: string
  keywords: string
}

export const SETTING_SEARCH_INDEX: readonly SettingSearchEntry[] = [
  { group: 'connection', label: 'Local server provider and endpoint', keywords: 'connection provider ollama unsloth lm studio exo omlx custom base url endpoint' },
  { group: 'connection', label: 'Cloud providers opt-in and API key', keywords: 'connection cloud provider openrouter openai anthropic groq deepseek xai mistral together fireworks google gemini api key' },
  { group: 'connection', label: 'Sandbox engine sidecar', keywords: 'connection sandbox seatbelt disable enable security permissions sidecar unsafe' },
  { group: 'models', label: 'Model context window override', keywords: 'models context window tokens override limit' },
  { group: 'models', label: 'Model capabilities and compatibility', keywords: 'models context capabilities compatibility reasoning effort prompt cache tools vision quantization profile max tokens field' },
  { group: 'tools', label: 'Tools', keywords: 'tools enabled disabled builtin shell browser computer' },
  { group: 'hooks', label: 'Hooks', keywords: 'hooks lifecycle automation shell events pre tool post tool' },
  { group: 'skills', label: 'Skills', keywords: 'skills bundled project user instructions' },
  { group: 'mcp', label: 'MCP servers', keywords: 'mcp model context protocol servers stdio http sse tools' },
  { group: 'agents', label: 'Agents', keywords: 'agents subagents definitions delegation' },
  { group: 'automations', label: 'Automations', keywords: 'automations scheduled recurring tasks cron' },
  { group: 'remote', label: 'Remote control', keywords: 'remote control pair server device' },
  { group: 'plugins', label: 'Plugins', keywords: 'plugins extensions' },
  { group: 'memory', label: 'Memory', keywords: 'memory project memory consolidate dream' },
  { group: 'browser', label: 'Browser', keywords: 'browser allowed hosts web browsing' },
  { group: 'computer', label: 'Computer use', keywords: 'computer use apps permissions screen' },
  { group: 'permissions', label: 'Permission rules and blocked actions', keywords: 'permissions rules ask deny allow blocked actions' },
  { group: 'appearance', label: 'Theme and text size', keywords: 'appearance theme light dark system text size font compact large' },
  { group: 'shortcuts', label: 'Keyboard shortcuts', keywords: 'shortcuts keys keyboard commands palette' }
]

export const SETTINGS_GROUP_LABELS: Record<SettingsSearchGroup, string> = {
  connection: 'Connection',
  models: 'Models',
  tools: 'Tools',
  hooks: 'Hooks',
  skills: 'Skills',
  mcp: 'MCP',
  agents: 'Agents',
  automations: 'Automations',
  remote: 'Remote',
  plugins: 'Plugins',
  memory: 'Memory',
  browser: 'Browser',
  computer: 'Computer',
  permissions: 'Permissions',
  appearance: 'Appearance',
  shortcuts: 'Shortcuts'
}

/** Case-insensitive all-token search over labels, keywords and group labels. */
export function searchSettings(query: string, limit = 12): SettingSearchEntry[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return []
  return SETTING_SEARCH_INDEX.filter((entry) => {
    const haystack = `${entry.label} ${entry.keywords} ${SETTINGS_GROUP_LABELS[entry.group]}`.toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  }).slice(0, Math.max(0, limit))
}


/** Groups that expose engine internals; hidden in the default assistant surface. */
export const SETTINGS_ADVANCED_GROUPS: ReadonlySet<SettingsSearchGroup> = new Set([
  'tools',
  'hooks',
  'skills',
  'mcp',
  'agents',
  'remote',
  'plugins',
  'memory',
  'browser',
  'permissions'
])

export function isAdvancedSettingsGroup(group: SettingsSearchGroup): boolean {
  return SETTINGS_ADVANCED_GROUPS.has(group)
}

/** Assistant-friendly labels for the visible groups. */
export const SETTINGS_ASSISTANT_LABELS: Partial<Record<SettingsSearchGroup, string>> = {
  connection: 'AI provider',
  automations: 'Scheduled tasks',
  computer: 'Computer use'
}

export function visibleSettingsGroups(experience: 'assistant' | 'developer' | undefined): SettingsSearchGroup[] {
  const all: SettingsSearchGroup[] = [
    'connection',
    'models',
    'tools',
    'hooks',
    'skills',
    'mcp',
    'agents',
    'automations',
    'remote',
    'plugins',
    'memory',
    'browser',
    'computer',
    'permissions',
    'appearance',
    'shortcuts'
  ]
  return experience === 'developer' ? all : all.filter((group) => !isAdvancedSettingsGroup(group))
}
