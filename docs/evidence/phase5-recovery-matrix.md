# Phase 5 — malformed tool-call recovery matrix

Implementation: AgentCore `ToolCallRepair.swift` (revision `4a2cfa8` and later), sidecar compact tool-schema policy (`PlannedBackend.swift`), and AgentLoop bounded recovery nudge/retry flow.

## Covered failure families

| Family | Examples | Behavior |
|---|---|---|
| Names | aliases (`read`, `bash`, `ls`, `rm`), case/hyphen/namespace (`functions.read_file`), typos (`read_fiel`), MCP `server__tool` preserved | canonical alias/typo repair; unknown names stay unknown for hint/error |
| JSON punctuation | trailing commas in objects/arrays/nested, missing comma between fields, whitespace/newlines | repaired to valid object JSON |
| Wrappers | Markdown fences, prose before/after, `<tool_call>`, `<function=...>`, `[TOOL_CALL]` | outermost valid object extracted and repaired |
| Encoding variants | double-encoded JSON strings (including malformed inner JSON), single quotes, smart quotes, unquoted keys, truncated missing closing braces | repaired when unambiguous; otherwise original text is preserved for normal tool error + nudge path |
| Empty/broken | empty args → `{}` without repair; `{`, `not json`, arrays, scalar null/true, `{"a": }` | rejected safely, never dispatched as a valid call, never causes crash |

Tests: `Tests/AgentCoreTests/ToolCallRepairTests.swift` includes a 30-case malformed matrix plus 30 canonical-name cases. Sidecar scripted benchmark task `malformed-arguments-repair` and `tests/sidecar-roundtrip.test.ts` cover end-to-end repair. Compact models (≤16k window) receive core tool schemas + `tool_search`; no-tool models receive none. Repairs never bypass permission, approval, path-confinement or Plan-mode policy because they only normalize name/arguments before the same dispatch path.
