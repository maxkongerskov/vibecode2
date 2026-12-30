/**
 * Product surface profile. `assistant` is the default non-technical desk:
 * simple settings and plain-language presentation, while the engine keeps the
 * full coding toolset. `developer` additionally exposes internals (tools, hooks,
 * MCP, plugins, permissions rules, remote, raw diagnostics).
 */
export type ExperienceMode = 'assistant' | 'developer'
