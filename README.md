# VibeCode2

**The desk for your own models.**

VibeCode2 is an **assistant-first desktop coding agent for local models**. The human talks
to it in a calm chat surface, approves in plain language, and sees outcomes plus green/red
code changes — no user terminal and no code editor. The model keeps the full engineering
toolset (`run_shell`, file edits, tests, LSP, MCP, browser, checkpoints) inside the pinned
`AgentCore` sidecar. Electron + TypeScript shell, React surface. Local by default; named
cloud providers are explicit opt-in, and there is no telemetry. On macOS, Settings →
Computer use surfaces Full Disk Access (with a one-click System Settings link) so the
agent can work with files anywhere on your Mac. Engine internals live behind
Settings → Developer tools.

> Working name and working tagline — both are open decisions in DIRECTION §10.

## Status

**Phase 11 — packaged, with the Phase 9 browser and Phase 10 UX polish pass landed.** `protocol/v0` (Phase 1) is
defined once in `protocol/v0/protocol.json` and generated into TypeScript and Swift; the
`vibecode2-headless` sidecar drives the pinned `AgentCore` loop over NDJSON with
deterministic fixtures under `fixtures/transcripts/`, and opens every named local
backend (Ollama, Unsloth Studio, LM Studio, EXO, oMLX, custom `/v1`). Phase 2 shipped
the Warm Instrument tokens and primitives (`#/kitchen`). Phase 3 turns the recorded
engine events into the transcript with Quiet · Standard · Verbose and Focus as pure view
policy (`#/gallery`). Phase 4 added the instrument — an event-derived state machine, the
state line above the composer with a turn timer, the title-bar HUD pill (session token
odometer, tok/s, context meter from the latest `usage` over the model window), and the
turn footer's `tok/s`. Phase 5 added the Composer (multiline input, Return send /
Shift-Return newline, ⌘. stop, queue bar) with its Model, Think, Verbose, Focus and
Permission chips, per-project mode memory, the model picker fed by the backend's
`/v1/models` with context length + thinking capability and a connection test, and the
preload → IPC → `EngineHost` bridge that carries them to the sidecar. Phase 6 is the app
shell (the default route): a sidebar with Chats, Projects and Models, search, recents,
New chat, folder binding and a Settings entry; a title menu with rename, duplicate,
export, review and delete; a ⌘K command palette; and a review sheet for worktree diffs
with Merge into base or Discard. Projects bind a folder; git projects isolate each chat
in its own worktree (`vibecode2/<session>`) by default. Everything persists in
VibeCode2's own store (`~/Library/Application Support/VibeCode2/`): projects, the chat
index, per-project modes, settings and each conversation's transcript, so a relaunch
restores the transcript, modes and worktree. `npm run smoke:sessions` proves the Phase 6
gate: create → chat → quit → relaunch → restored; worktree created, review sheet shows
the diff, merge lands it in the project. Phase 7 is safety made visible: the in-thread
approval row (Deny · Allow once · Always allow · Never allow, with a prefix suggestion
that writes the rule and allows this turn), patch review that holds the write until you
decide, settled receipts that fade once they stop mattering, a Permissions sheet with a
rule editor (deny/ask/allow over AgentCore's own grammar, written to
`<project>/.vibecoder/permissions.json` tagged `vibecode2`) and a recently-blocked log,
plus the plan surfaces — a read-only badge in the header and a live plan card folded from
the engine's checklist. Decisions go back over the protocol (`approval.decision`,
`patch.decision`, `permissions.set`); refusals come from the engine, never from a
fabricated one. `npm run smoke:permissions` proves the Phase 7 gate: ask-first blocks the
turn until you answer, deny produces the engine's refusal and a blocked-log entry, and
plan-only refuses a mutating command at dispatch. Phase 8 is the settings desk: one sheet,
ten grouped panels — Connection (every named backend, an editable custom endpoint, a live
*Check now* probe, an optional per-backend API key, the store path), Models (the probed list, each with the context window the
HUD divides by), Tools (the engine's own catalog in Core and Extra, where only your edits are
stored and everything else keeps the engine's default), Hooks (a command plus an event; the
desk keeps its own hooks file and points the engine at it, so only the hooks listed here run),
Skills (a switch writes `disable-model-invocation` in that skill's own `SKILL.md` and touches
nothing else in it), MCP (stdio or http/sse with a validated name, kept in VibeCode2's own
store), Memory (off by default here, consolidation locked behind the store), Permissions (the
Phase 7 sheet, from here), Appearance (theme and text size) and Shortcuts. Changes ride
`settings.update` on the running session — never a reconnect — and the sidecar answers with the
refreshed catalog. `npm run smoke:settings` proves the Phase 8 gate against the real sidecar: a
tool switched off in the panel is missing from the next request and comes back when the edit is
cleared; a hook added in the panel lands in the desk's hooks file and is executed by the engine;
a skill switch writes and then cleans the key in its own file; an invalid MCP name is refused
and nothing half-written is left behind. A backend that wants a Bearer key (Unsloth Studio does
on every `/v1/*` request) gets one from Connection: the key is stored in `api-keys.json` beside
your settings, readable only by your user, attached by the main process to the probe and to
`session.start`, and never sent to the window again or written to a log. Without it the check
says what the server said — `HTTP 401 — Not authenticated`.

Phase 9 is the policy-gated browser sidecar: an off-screen, non-persistent `WKWebView`
in the sidecar installs AgentCore's four browser verbs only when the project's browsing
switch is on. Navigate and snapshot are reads against the project's exact host
allow-list; click and type always raise a fresh approval row showing the selector and
the typed text, with no remembered grant for page actions. Every attempt — allowed or
refused — writes a `browser.visit` transcript row and this project's hashed browse log;
Settings → Browser edits the switch, hosts and log. `npm run smoke:browser` proves the
gate end to end against a page the smoke serves itself.

Phase 10 is the UX/UI polish pass: streaming prose drains on `requestAnimationFrame`,
thinking cards shimmer with live elapsed time and seal with *Thought for Ns*, plan steps
settle in place with live progress, tool cards keep stable heights, and approvals are the
hero card. Reduced motion collapses every animation. `npm run smoke:ux` plays one scripted
multi-step turn and asserts zero mid-turn block remounts, one breathing caret settling to
zero, live task progress, mode/theme screenshots and reduced-motion collapse.

Also landed in the same pass (see `docs/ARCHITECTURE-REVIEW.md`): Plan-mode mutation
blocking through `ask` rules, Seatbelt-fenced sidecars with hidden repo MCP/Claude
config and `CFFIXED_USER_HOME` engine isolation, a per-chat `EngineSessionPool` with
keyed event routing, exact engine-history resume (`session.start.history` /
`session.history`), a default-deny local-first backend URL policy, synchronous final
checkpoints, non-mutating worktree review, hashed browse logs and enforced ESLint module
sides.

Phase 11 is packaging: `npm run package` builds the release sidecar, assembles
`dist/VibeCode2.app` from the local Electron template, bundles `out/` and the sidecar under
`Contents/Resources`, sets `dev.max.vibecode2`, ad-hoc signs locally (or signs with a
Developer ID SHA-1 supplied in `VIBECODE2_SIGN_IDENTITY`), notarizes only with credentials,
creates the DMG and writes `latest-mac.json` / `update-channel.json` (plus
`package-report.json`). `npm run package -- --verify` runs the verifier at the end of a
build; `npm run verify` checks an existing dist offline (app/subapp signature, bundled
sidecar executable, manifest fields, update-channel consistency and the DMG size/sha256
against the real file; pass `-- --dist <dir>` for another folder or
`-- --require-notarized` to enforce notarization). `npm run status` is a local-only
read-only harness report (repo/build artifacts, dist verification summary, store counts;
no network, no tokens/keys/content; `-- --json` for machine output). `npm run smoke:live`
copies the packaged app into a clean temp folder, verifies its signature and takes one live
turn on the local Unsloth Studio or Ollama model (the Studio Qwen4 gate passed).


## Documents

- [DIRECTION.md](./DIRECTION.md) — purpose, visual system, the instrument, modes. *Design authority.*
- [PLAN.md](./PLAN.md) — phases, gates, progress log.
- [ASSETS.md](./ASSETS.md) — what we bring from VibeCoder and what we leave behind.
- [docs/PLUGINS.md](./docs/PLUGINS.md) — declarative plugin bundles (commands, agents, skills, hooks, MCP).

## Develop

```bash
npm install
npm run dev            # opens the window with tokens loaded
npm run sidecar:build  # compiles sidecar/.build/debug/vibecode2-headless
npm run check          # protocol drift check + typecheck + lint + tests
npm run bench          # offline scripted benchmark (34 tasks); writes benchmarks/results/latest.{json,md}
npm run bench:cross-agent # opt-in live comparison vs OpenCode (same model/tasks); cross-agent-latest.{json,md}
npm run smoke          # build, open window, capture evidence, quit
npm run smoke:kitchen  # build, open #/kitchen, capture light + dark evidence
npm run smoke:gallery  # build, open #/gallery, capture fixture replays (light/dark, modes)
npm run smoke:instrument # build, open #/instrument, capture HUD + state line, live replay/stop
npm run smoke:modes    # build, open #/desk against the real sidecar + scripted mock backend; drive the chips
npm run smoke:sessions # build, two Electron launches over one scratch store: create → chat → quit → relaunch → review → merge
npm run smoke:permissions # build, drive ask-first → allow/deny → rule written → plan refusal → permissions sheet, over the real sidecar
npm run smoke:settings # build, drive the settings sheet → tools/hooks/skills/MCP/memory, and prove it on the wire and on disk
npm run smoke:browser  # build, drive the Phase-9 browser gate (navigate/snapshot/click/type approvals, refusal, browse log) in dark theme
npm run smoke:ux       # build, play the Phase-10 scripted stream, reduced motion, and capture mode/theme screenshots
npm run package        # release sidecar + dist/VibeCode2.app, ad-hoc (or Developer ID) signing, DMG + update manifest
npm run verify         # offline verify existing dist: app signature, sidecar, latest-mac.json fields, update-channel, DMG sha256/size
npm run status         # local-only harness status report (repo, artifacts, dist verify summary, store counts)
npm run smoke:live     # clean-install the packaged app and take one live turn on the local Unsloth Studio / Ollama model
```

Opt-in live/local-model benchmark (no network unless explicitly enabled): `npm run bench -- --live
--base-url http://127.0.0.1:8888/v1 --model <id>` (or `VIBECODE2_BENCH_LIVE=1` with
`VIBECODE2_BENCH_BASE_URL` and `VIBECODE2_BENCH_MODEL`; optional key via `VIBECODE2_BENCH_API_KEY`
or `--api-key-env NAME`). Results go to `benchmarks/results/live-latest.{json,md}` so the scripted
baseline is untouched.

Cross-agent comparison runs the same 20 natural-prompt live tasks against VibeCode2 and OpenCode
with identical endpoint/model/fixtures/prompt/verifier/timeout/repeats:
`npm run bench:cross-agent -- --live --base-url <url> --model <id> --agents vibecode2,opencode`
(OpenCode CLI resolved from `PATH` or `VIBECODE2_OPENCODE_BIN`; it uses an isolated temporary
HOME/config and never edits your OpenCode configuration). Reports go to
`benchmarks/results/cross-agent-latest.{json,md}` with per-agent metrics and head-to-head results.

Packaging environment: set `VIBECODE2_SIGN_IDENTITY=<SHA-1>` (and `VIBECODE2_NOTARIZE=1`
with `APPLE_ID`, `APPLE_TEAM_ID`, `APPLE_APP_PASSWORD`) for Developer ID signing and
notarization. Without credentials the local build is ad-hoc signed and the manifest records
`signing: "ad-hoc", notarized: false` — nothing claims more than it did.

Requires Node 22+ on macOS and `git` for project worktrees. The sidecar additionally needs
Xcode and a Swift toolchain. The smokes that run the app shell use a throwaway store under
the system temp folder unless `VIBECODE2_STORE_DIR` is set, so they never touch your real
chats.
`sidecar/Package.swift` pins AgentCore by Git revision; to build against a local VibeCoder
checkout instead, set `VIBECODE2_AGENTCORE_PATH=/path/to/VibeCoder` for `sidecar:build`.
Round-trip tests spawn the built binary; rebuild after changing sidecar sources.

Re-record transcript fixtures after an intended protocol change:

```bash
VIBECODE2_UPDATE_FIXTURES=1 npx vitest run tests/sidecar-roundtrip.test.ts
```
