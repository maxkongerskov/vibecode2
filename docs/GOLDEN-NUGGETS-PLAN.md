# VibeCode2 — Golden Nuggets plan (draft, awaiting approval)

Status: **DRAFT — no implementation started.**
Date: 2026-12-29
Scope: pull the highest-leverage capabilities from the latest OpenCode, Hermes Agent, Codex, and Claude Code into VibeCode2, without weakening VibeCode2's local-first, auditable, sandboxed design.

## Why this program

The latest upstream projects converged on the same capability stack:

- **Context in the composer** — `@file/@folder/@diff/@git/@url` references, file mentions, image paste, attachments, structured context budgets.
- **Commands as a surface** — slash commands, custom Markdown commands, built-in workflow commands (`/compact`, `/plan`, `/review`, `/rewind`, `/init`, `/loop`).
- **Agents and jobs as first-class objects** — named subagents, parallel delegation, background shell jobs, live progress, steering/stopping, isolated worktrees.
- **Safety with a recovery path** — checkpoints, rewind, file version history, fork/branch from a turn, preview-before-restore.
- **Codebase intelligence** — LSP diagnostics after edits, project verification loops, selective diff/hunk review, terminal, full-text session search.
- **Persistent steering** — layered project instructions (`AGENTS.md`, `CLAUDE.md`, `.cursorrules`, `.hermes.md`), bounded memory, progressive context discovery, `/init`.
- **An ecosystem** — skills hubs, declarative plugins, custom tools, MCP OAuth/health/tasks.
- **Automation and remote control** — cron/loop/goals, Telegram/Discord/Slack gateways, local API/ACP surfaces.

VibeCode2 already has the hard runtime foundations: generated protocol, per-chat sidecar pool, exact history resume, Seatbelt sandbox + write fence, local-first backend policy, worktree isolation, permission/approval/patch gates, persistence, browser gate, instrumentation, and solid tests/smokes.

The pinned AgentCore checkout also already contains many of the needed primitives: `SlashCommandDispatcher`, `ContextAttachment`, `ProjectFileIndex`, `CheckpointStore`, `RestoreCheckpointTool`, LSP/SourceKit hosts, `ConversationSearch`, `SubagentCatalog`, `TaskTool`, `BackgroundJobManager`, `WebSearchTool`, `FetchURLTool`, and memory tools. The main gap is **product wiring, defaults, UI, persistence, and safety policy**, not a new agent loop.

Goal: make VibeCode2 the best local-first coding agent — frontier workflow capability, local weights only, honest instrumentation, calm UI.

## Licensing and non-negotiables

- **OpenCode**: MIT — code can be ported with license/attribution preserved.
- **Hermes Agent**: MIT — code can be ported with license/attribution preserved.
- **Codex**: Apache-2.0 — code can be ported with NOTICE/attribution and modification notes.
- **Claude Code**: `LICENSE.md` is proprietary ("all rights reserved"). **Do not copy code.** Use its public changelog/docs as behavioural references and implement clean-room ideas.
- VibeCode2 stays MIT; add `THIRD_PARTY_NOTICES.md` entries for any directly ported code.
- Keep VibeCode2 invariants: local-first default, explicit cloud opt-in, no cloud telemetry, tokens-only CSS outside tokens.css, no raw colors, generated protocol types stay in sync, existing selectors/test IDs preserved unless explicitly versioned.
- Each phase lands independently with tests, smokes/evidence, a clean commit, and a rollback point.
- No silent permission relaxation: new tools respect Plan/Ask/Edit/Yolo, path confinement, local-first endpoints, and browser/network policies.

## Golden nuggets to take

### A. Composer context and attachments — *Hermes + OpenCode + Codex/Claude patterns*
- `@file`, `@file:path:lines`, `@folder`, `@diff`, `@staged`, `@git:N`, `@chat`, `@url` references with inline expansion, bounded size/token limits, secret-path denylist, traversal protection.
- Fuzzy `@` picker backed by the workspace file index; file/drag-drop/image paste chips with preview, size estimate, and removal.
- Protocol extension for `user.message` attachments/context refs; display context cost in the composer.
- **Source nuggets:** Hermes context-references model and security rules; OpenCode mentions; Claude/Codex image attachment UX.

### B. Slash commands, custom commands, compaction UX — *OpenCode + Hermes + Claude patterns*
- Composer `/` autocomplete: `/compact [focus]`, `/model`, `/effort`, `/plan`, `/rewind`, `/undo`, `/fork`, `/new`, `/rename`, `/export`, `/init`, `/review`, `/commit`, `/pr`, `/skill`, `/remember`, `/help`, `/status`.
- Project/user custom Markdown commands (`.vibecoder/commands/*.md`, global commands) with frontmatter (`description`, `agent`, `model`) and `$ARGUMENTS`.
- Manual compaction with focus/preserve instructions; archived pre-compaction transcript accessible via "Show older messages"; compaction summary card; rewind/fork survive compaction.
- **Source nuggets:** OpenCode command files, Hermes slash/rollback model, Claude compaction/archive behaviour (clean-room).

### C. Subagents, parallel delegation, and agent roster — *OpenCode + Hermes + Claude + Codex*
- Built-in agents: **Explore** (read-only search), **Reviewer**, **Tester**, plus custom agents in `.vibecoder/agents/*.md`.
- `@agent` invocation and Settings → Agents editor (name, description, tools, model, permission clamp).
- Parallel/background delegation with isolated conversations, optional worktrees, live tool stream, stop/steer/continue, concurrency limits, optional JSON output schema.
- Permission escalation remains impossible: child agents inherit clamped modes; worktree isolation optional.
- **Source nuggets:** OpenCode Build/Plan/General/Explore; Hermes `delegate_task` batch/background/`output_schema`; Claude subagent/task views; Codex agent roles/message board.

### D. Background jobs / Activity surface — *Claude + Hermes + Codex + OpenCode*
- First-class Jobs drawer: running/finished jobs, command, cwd, elapsed time, output search, stop/kill, "send output to composer", notification when a job finishes while you're away.
- Enable and surface AgentCore background tools by default in a recommended "coding + background" template; protocol events for job started/updated/completed; persistence across chat switch.
- **Source nuggets:** Claude `/tasks` + `/background`; Hermes terminal/process management; Codex unified exec; OpenCode job/terminal model.

### E. Shadow-git checkpoints, rewind, file versions, fork — *Hermes + Claude*
- Shadow-git per-project store (never touches the real `.git`) snapshots before file mutations and destructive shell commands, one per directory/turn.
- Per-turn "Restore code" with diff preview; conflict detection if files changed since; single-file version history; "Fork from here" / branch conversation from a turn.
- Retain and wire AgentCore `CheckpointStore`/`RestoreCheckpointTool` where suitable; add shadow-git for binary/large/deleted files and long history.
- **Source nuggets:** Hermes checkpoints/rollback/version-history implementation (MIT); Claude `/rewind`, `/fork`, `/branch` UX.

### F. Project instructions + persistent memory — *Hermes + OpenCode + Codex + Claude*
- Layered instruction discovery: `.hermes.md`-style project override, `.agentos/instructions.md`, `AGENTS.override.md`, `AGENTS.md` chain from git root to cwd, `CLAUDE.md`, `.cursorrules`; progressive subdirectory loading; provenance headers; token budget.
- Settings → Instructions: see loaded files, edit the active project instruction file, `/init` to draft/improve it from repo facts.
- Bounded memory files (`MEMORY.md`, `USER.md`) with usage meter, frozen snapshot semantics, change notices, pending-write approval queue (`/memory pending|approve`), per-project opt-in.
- **Source nuggets:** Hermes context-files/memory docs (MIT implementation), OpenCode `/init`, Codex AGENTS.md, Claude auto-memory/CLAUDE.md.

### G. LSP diagnostics + verification loop — *OpenCode + Hermes*
- Language-server manager for TS/JS, Swift, Python, Rust first; auto-detect installed servers, optional install/command override; diagnostics after `write_file`/`edit_file`/`apply_patch` compare pre/post edit and feed only new issues to the model.
- Problems panel/turn badge with file/line/severity; `get_diagnostics` tool; cap output; graceful fallback to syntax/linters.
- Per-project verify commands (test/lint/build) auto-run after edits or on demand; receipts in transcript and retry hint to the model.
- **Source nuggets:** OpenCode LSP server registry (MIT); Hermes post-write LSP diffing/truncation (MIT); AgentCore LSP/SourceKit infrastructure already present.

### H. Web research — *Hermes + Claude + OpenCode*
- `web_search` + `web_extract` first-class: provider selection (SearXNG, DDGS, Brave, Firecrawl/Tavily/Exa/Perplexity or keyless fallback), API keys in keychain/store, per-domain allow/deny rules, permission prompts, URL fetch cache, head/tail truncation with full-text file handoff, citation/source cards in transcript.
- Local dev URLs bypass cache; block private URLs unless explicitly allowed; SSRF-safe redirect handling.
- **Source nuggets:** Hermes multi-provider search/extract/caching/truncation (MIT); Claude WebSearch/WebFetch UX; OpenCode webfetch/websearch plugin points; AgentCore `WebSearchTool`/`FetchURLTool`.

### I. Skills, plugins, MCP lifecycle — *Hermes + OpenCode + Claude + Codex*
- Skills: discovery across `.vibecoder`, `.claude`, `.agents`; Skills Hub/install from URL/repo/folder with security scan + confirmation; agent-created skills review/promote; enable/disable per project/user; progressive disclosure.
- Declarative plugin bundles (`plugin.json` + commands/agents/skills/hooks/MCP) are loaded from project `.vibecoder/plugins/<id>/` (see `docs/PLUGINS.md`); folder/GitHub install and an optional sandboxed JS plugin host for hooks/custom tools with explicit trust and permissions remain future work.
- MCP: per-server state (`connected`, `disabled`, `needs_auth`, `error`), contributed tool inventory, reconnect/restart, OAuth/PKCE browser flow, long-running MCP tasks surfaced as jobs, clear error/logs.
- **Source nuggets:** Hermes Skills Hub/connections (MIT); OpenCode plugins/custom tools/skills paths (MIT); Claude plugin marketplace/MCP tasks/OAuth/forms (behaviour only); Codex plugin host/rmcp OAuth/elicitation (Apache-2.0).

### J. Session search, terminal, selective review, code review — *Hermes + OpenCode + Claude + Codex*
- Full-text transcript search (FTS/index) in sidebar/⌘K with snippets, jump-to-turn, `@chat` handoff via `read_session_context`; fork/resume from results.
- Integrated terminal drawer (PTY or persistent job shell) in chat cwd/worktree; send selection to composer; terminal output context reference.
- Review sheet upgrades: per-file/hunk accept/reject, diff tabs per repo, commit composer, push/create PR, structured `/code-review` using `REVIEW.md` and optional Reviewer subagent.
- **Source nuggets:** Hermes FTS5 session search + `@chat`; OpenCode terminal-surface/review/workspace tools; Claude `/code-review`, `/diff`, `/tasks`; Codex worktree/apply-patch/app-server.

### K. Execution tools, automations, goals, loops — *Hermes + Claude + OpenCode/Codex*
- `execute_code`: sandboxed Python/JS script runner with RPC access to controlled tools; returns only reduced result to context; permission-gated and audited. (Hermes `execute_code` / OpenCode code-mode / Codex code-mode host patterns; implement cleanly inside VibeCode2's sandbox.)
- Goals and loops: `/goal` persistent objective with limits/auto-continue, `/loop` scheduled wakeups, `/tasks` panel; cron/automation studio with natural-language schedule, pause/edit/run-now, run history, notifications.
- **Source nuggets:** Hermes cron scheduler/loops/context engine (MIT); Claude `/goal`, `/loop`, `/tasks`, workflows; OpenCode automations; Codex thread/automation primitives.

### L. Bots / remote gateway + local API/ACP — *Hermes + OpenCode + Codex + Claude*
- Optional local gateway in Electron main: pair once with a code, allowlisted chats/users, route prompts to a selected VibeCode2 session, stream status/notifications, reply to approvals/questions with buttons/commands, `/new`, `/status`, `/stop`, `/model`; start with Telegram + Discord, then Slack; tokens in keychain/safeStorage, off by default, kill switch, no telemetry.
- Local API/ACP bridge on loopback: JSON/WebSocket protocol v0 and/or ACP adapter so editors/CLI/bots can drive VibeCode2; bearer token + pairing; same permission gates and local-first backend policy.
- **Source nuggets:** Hermes messaging gateway + ACP/API server; OpenCode ACP/SDK/server; Codex app-server/remote-control; Claude Remote Control/SDK (behaviour only).

### M. Multimodal and stretch
- Image paste/thumbnail already in A; add image-aware tool result rendering and optional local-model vision capability detection.
- Optional voice dictation/TTS later; not in baseline token estimate.
- Optional MCP server mode, custom model benchmark/compare, and plugin marketplace UI after baseline.

## Proposed implementation phases (each phase = tests + evidence + commit)

| Phase | Deliverable | Key files/modules | Gate | Token estimate |
|---|---|---|---|---|
| 0 | Plan approval, notices, protocol conventions, branch/commit strategy | docs, protocol notes | Plan approved | ~20k |
| 1 | Composer `@` refs + attachments + image/file drop | `composer`, `session/DeskView`, `controller`, `protocol/v0`, `main/workspace-ipc`, `engine-bridge` | unit + smoke:modes/sessions + new composer smoke | 180–260k |
| 2 | Slash/custom commands + manual compaction/archive | `composer`, `session/controller`, `sidecar` commands, `transcript` | command tests + smoke:modes/ux | 120–180k |
| 3 | Instructions chain + memory UI + `/init` | `main` project-context loader, `engine-ipc`, Settings/Instructions, sidecar context loader | tests + smoke:settings | 120–180k |
| 4 | Subagents roster + background jobs/Activity + parallel delegation | `sidecar` task/job wiring, `session`, new `jobs` module, `protocol`, `EnginePanels`/Activity UI | sidecar tests + new smoke:agents/jobs | 350–500k |
| 5 | Shadow-git checkpoints + rewind/fork + file history | new `checkpoints` module (main/sidecar), `projects/worktree`, transcript turn actions, `session` fork | checkpoint conflict tests + smoke:sessions | 280–400k |
| 6 | LSP diagnostics + Problems panel + verify loop | new `lsp` module, sidecar diagnostics integration, settings, transcript/UI badge | LSP fixture tests + smoke:lsp | 350–500k |
| 7 | Full-text session search + handoff | main transcript index/search, `Palette`/`Sidebar`, `session` handoff | tests + smoke:sessions | 80–120k |
| 8 | Web search/extract providers/cache/citations/permissions | `sidecar` web tool wrapper, main key storage, Settings → Web, transcript source cards | mocked provider tests + smoke:settings | 180–260k |
| 9 | Terminal drawer + selective diff review + git commit/PR + code review | new `terminal` module, `ReviewSheet`, `worktree`, `transcript`, subagent Reviewer | PTY tests + smoke:review | 380–550k |
| 10 | `execute_code` sandboxed runner | sidecar tool wrapper using existing sandbox, protocol settings, tests | sandbox escape tests + smoke | 180–260k |
| 11 | Skills Hub + declarative plugins + MCP health/OAuth/tasks | `main` plugin/skill installer, `engine-ipc` MCP OAuth/health, `EnginePanels`, sandboxed JS host (stretch) | installer/OAuth tests + smoke:settings | 350–500k |
| 12 | Goals/loops/cron automations UI | main scheduler + `session` controller, Settings/Activity, notifications | scheduler tests + smoke:automations | 200–300k |
| 13 | Bots gateway (Telegram/Discord/Slack) + local API/ACP bridge | new `gateway`/`api` main modules, keychain, pairing, approval routing | mocked bot server tests + security smoke | 350–500k |
| 14 | Integration polish, performance, packaging, docs, full gates | all mutable modules, `package`, docs/evidence | `npm run check`, all smokes, package, `smoke:live` Qwen4 | 150–250k |

**Baseline estimate (phases 1–14): ~3.4–5.2M tokens**, midpoint ~**4.1M**.
Add 25–40% for rework, context overhead, review, and unexpected engine gaps: **plan ~4.5–7M cumulative agent tokens** (~**5–6M** expected). Optional voice/marketplace stretch adds **~150–300k**. I will run it in phased sessions with commits/checkpoints, not one giant context.

## Sequencing / milestones

- **Milestone 1 — daily-driver parity:** Phases 1→2→3→4. VibeCode2 immediately feels like OpenCode/Claude Code in the composer, commands, instructions, agents, and jobs.
- **Milestone 2 — trust & code quality:** Phases 5→6→7. Safe experimentation, LSP feedback, searchable history.
- **Milestone 3 — research, review, terminal:** Phases 8→9→10. Web, terminal, selective review, code review, execution tool.
- **Milestone 4 — ecosystem & reach:** Phases 11→12→13→14. Skills/plugins/MCP, automations, bots/API/ACP, final package/live gate.

## Risks / decisions

- **Protocol churn:** only additive optional fields first; regenerate `protocol/v0` TypeScript/Swift; update fixtures with the existing fixture command; keep old clients/tests passing.
- **Sandbox vs new tools:** LSP, terminal, shadow-git, plugins, bots, execute_code must run inside explicit sandboxes/policies and never weaken existing Seatbelt/write-fence/local-only rules.
- **Local model context limits:** all context attachments, web extracts, diagnostics, and subagent handoffs need strict token budgets and truncation-to-file.
- **New dependencies:** PTY/xterm, plugin host, and provider clients are the main packaging/signing risk; keep them isolated to main/plugin modules and test packaged app early.
- **Claude Code code is off-limits:** implement behaviour clean-room; cite only public docs/changelog, never copy source.
- **Bots/security:** opt-in, keychain-stored secrets, pairing + allowlist, no open inbound port by default, approval prompts remain explicit.

## Notice

**No code will be written until you approve this plan.** Suggested first tranche: Milestone 1 (phases 1–4) so we can validate the approach and burn rate before the full giga task. Reply with scope changes or “go”.
