# Declarative plugins

VibeCode2 plugins are **declarative bundles with optional managed executable tools** stored
in the bound project:

```text
.vibecoder/plugins/<id>/
  plugin.json                 optional metadata + tools/hooks/MCP declarations
  commands/*.md               slash commands (/name) expanded by the composer
  agents/*.md                 custom task subagents
  skills/<name>/SKILL.md      model-invocable skills
  bin/<tool>                  optional executable referenced by plugin.json tools[]
```

`<id>` is the folder name and must match `^[a-z0-9][a-z0-9_-]{0,63}$`. `plugin.json` is
optional; when present it may carry `name`, `description`, `tools`, `hooks` and `mcp` arrays
in the same shape as `settings.update` (so bundle ids stay lowercase and path-safe).

Executable tools are opt-in and bounded: each entry declares a bundle-relative `command`,
optional `args`, a closed scalar `inputSchema` (string/integer/number/boolean properties and
string enums, `additionalProperties: false`), `timeoutSeconds` (1–60, default 10), `maxBytes`
(≤ 65,536, default 8,192) and `maxStderrBytes` (≤ 16,384, default 2,048). Input arrives as
JSON on stdin; the tool must print a JSON object `{"content": "...", "isError"?: bool}` on
stdout. Execution goes through normal permission/approval routing (Plan refuses it), runs in
a managed process group, receives only `PATH`, `LANG` and `TMPDIR`, and is killed on
timeout/cancel. Shell/SDK-level arbitrary code loading is not supported beyond these
declared entries.

## What loads

- **Commands** (`commands/*.md`, max 64 KB, safe filename, non-empty template) merge into the
  composer `/` menu with `source: "plugin"` and the bundle id as `plugin`.
- **Agents** (`agents/*.md`, max 64 KB, safe frontmatter name) appear in Settings → Agents
  and are staged as Markdown into VibeCode2's own engine home so AgentCore's `task` tool can
  resolve them. Project-local agents still win by discovery order.
- **Skills** (`skills/<name>/SKILL.md`) are discovered by the sidecar and shown in
  Settings → Skills, like project skills.
- **Hooks and MCP** arrays in `plugin.json` merge after the desk's own Settings entries;
  the desk's entries win on duplicate ids. Settings file writes stay in VibeCode2's own
  engine home (`VIBECODE2_ENGINE_HOME`), never in the project.

## Precedence

- Commands: plugin (alphabetically first bundle wins within plugins) < `.opencode/commands`
  < `.claude/commands` < `.vibecoder/commands` < user store commands.
- Agents: plugin (first bundle wins) < user store agents < `.claude/agents`
  < `.vibecoder/agents`.
- Built-in slash commands are always listed first in the composer.

## Validation and confinement

- Bundle roots, plugin folders, commands/agents directories and individual Markdown files
  must resolve (via `realpath`) inside the bound project; symlinked escapes are ignored.
- Files are bounded (64 KB commands/agents, 128 KB manifest, 1 MB skills, max 50 bundles,
  60 agents per source, 100 commands per source). Invalid names, directory entries and
  unparseable manifests are skipped without breaking discovery.
- Sidecar plugin hooks/MCP were always declarative manifest data; plugin agents are staged
  only as bounded, parseable Markdown under `<engine-home>/.vibecoder/agents/` with a managed
  prefix and reconciled on each settings apply. The sandbox/write fence is unchanged.

## Settings

Settings → Plugins lists each bundle with counts for commands, agents, skills, hooks and
MCP entries.
