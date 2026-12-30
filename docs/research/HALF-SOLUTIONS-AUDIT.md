# Half-solutions audit — VibeCode2 vs OpenCode / Codex

Date: 2026-12-30
Scope: **audit only** — find places where VibeCode2 has a working but incomplete
implementation ("half a solution") while another coding agent ships the complete
end-to-end mechanism. Full missing features (the Golden Nuggets backlog) and deliberate
security restrictions are out of scope.

Baselines inspected:

- VibeCode2 `7fa7429` + AgentCore `40e22f8` (`agentcore-safe-points`)
- OpenCode CLI **v2.6.7**, source checkout `e85a187d`
  (`/Users/maxkongerskov/Documents/Default Project/opencode`)
- Codex CLI **0.176.0** (`codex --help`, `codex features list`)

The strongest complete-implementation comparator is OpenCode v2.6.7; its source is local
and was read directly. Codex was checked where its surface/feature list gives a useful
second comparison.

## Summary

| # | Area | VibeCode2 has | Missing half | Comparator complete solution | Priority |
|---|---|---|---|---|---|
| 1 | Cancellation | Stop/cancel, SessionClose, shutdown, reconnect | Every `Task` cancellation is labelled "cancelled by user"; no cancellation cause | OpenCode distinguishes user stop, location shutdown, reload interruption, server restart | **P0** |
| 2 | Undo / rewind | Per-turn file checkpoints + `/undo` | Files only; no conversation/message rewind; shell edits not snapshotted; no conflict/undo-restore | OpenCode `SessionRevert` reverts to a message boundary with shadow-git snapshots, clear/commit | **P1** |
| 3 | Chat folder | Private scratch folder for new/fork/duplicate chats | Existing chat can never move/rebind to a project/folder; no model `cd` | OpenCode `SessionMove` + `cd` tool rebind location/project and migrate children | **P1** |
| 4 | Automations | UI list, localStorage schedule, `/loop` prompt | Runs in whichever chat is active; localStorage only; no history/outcomes/retry; renderer-only timer | OpenCode durable SQLite automations keyed to session/project with at/every/cron/event triggers, lease, history | **P1** |
| 5 | Background jobs | In-memory shell/subagent jobs, kill, model wake inject | UI only lists **running** jobs (3 s poll); jobs/history/output vanish after finish or process close; no child transcript | OpenCode durable `Job` rows (running/completed/error/cancelled), recovery, recent-completed list, output path, notifications | **P1** |
| 6 | Terminal | PTY via `/usr/bin/script`, drawer, line input | Rendered as raw `<pre>`, no ANSI/xterm/raw keys/resize; killed on drawer close; not persistent | OpenCode PTY service with write/resize/attach/list + WebSocket tickets + persistent PTY | **P2** |
| 7 | Follow-up queue | Single `queued` string + one `pendingSteer` | One queued message only, memory-only, no IDs/cancel/edit/restart survival | OpenCode durable `SessionInbox` with per-message IDs, steer/queue/cancel, dedupe; Codex `queue` | **P2** |
| 8 | Session search / cross-chat context | Sidebar scan of stored transcripts; `read_session_context` tool registered | Linear first-hit-per-session scan, no index/jump/pagination; model tool reads an unpopulated AgentCore store | OpenCode SQLite FTS5 + BM25, scoped search, message read incl. pre-compaction history, model tools | **P2** |
| 9 | ACP / remote prompt admission | ACP streaming, replay journal, cancel/fork/resume | Prompt admission is in-memory + random ID; retries duplicate turns; reload loses pending request | OpenCode `Session.prompt` accepts a client message ID, reconciles duplicates, admits to durable inbox | **P2** |

---

## 1. Cancellation attribution and lifecycle — P0

**VibeCode2 (half):** every cancellation path is collapsed into one bare `task.cancel()`:

- `sidecar/.../Sidecar.swift:78` (`shutdown`), `:320` (`handleSessionClose`) and `:465`
  (`handleCancel`) all cancel `activeTask` identically.
- `EngineHost.performStart` sends `close` whenever a live session is restarted
  (`src/modules/engine-bridge/host.ts:200-202`), so model/provider/session restarts reach
  the same cancellation path.
- `Sidecar.runTurn` converts any `CancellationError` to reason `"cancelled"`
  (`Sidecar.swift:1031`).
- AgentCore hard-codes user attribution for all Swift task cancellation:
  `ShellRunner.swift:127` emits `[cancelled by user — process terminated]` and exit 130
  whenever `shouldCancel()` (wired to `Task.isCancelled`) fires; `AgentLoop.swift:1324`,
  `:1377`, `:1411` and `ToolRegistry.swift:451`, `:474` emit
  `"Cancelled by user before execution."`. There is no cancellation reason in the API.

**OpenCode (complete):** interruption carries a cause through the runner and persisted
tool/message state:

- `packages/core/src/session/runner/step.ts:124` distinguishes
  `input.interruption?.() === "user"` for cooperative stop vs teardown.
- Separate error states `tool.interrupted` / `aborted` and messages
  `"Tool execution interrupted"`, `"Step interrupted"`, and
  `"Interaction cancelled because the location shut down"` (`step.ts:72-77`, `:360`,
  `:452-456`).
- Restart recovery persists `"Interrupted by server restart."` / `"Command cancelled
  because the server restarted"` (`packages/core/src/session/execution/restart.ts:211`,
  `:586`).

**Impact:** the UI blames the user for lifecycle teardown (close, reconnect, quit, engine
restart). This is exactly the misleading message seen in the recent `_scratch` DeepSeek
run.

**Smallest completion slice:** add an explicit cancellation cause to the protocol and
sidecar (`cancel` = user, `session.close`/reconnect = lifecycle, `shutdown` = app exit),
track it per active turn, and pass/derive it in AgentCore `ShellRunner` / `AgentLoop` /
`ToolRegistry`. Only explicit user Stop should say "cancelled by user"; other paths
should say "cancelled because the session closed/restarted". Add round-trip tests for
user cancel vs close vs shutdown and assert no "by user" text for non-user paths.

---

## 2. Undo / rewind is file-only, not conversation-aware — P1

**VibeCode2 (half):**

- `/undo` and `/rewind` are aliases that call only `ctrl.restoreCheckpoint()`
  (`src/modules/session/DeskView.tsx:636-637`), sending `checkpoint.restore` with the
  latest turn (`src/modules/session/controller.ts:992-998`).
- `CheckpointHistory.restore` blindly rewrites/deletes every file in the selected
  checkpoint (`sidecar/.../CheckpointHistory.swift:133-170`), without a conflict check,
  partial-file selection, or saving the pre-restore state for an "undo the undo".
- `CheckpointsPanel` restores the whole selected turn (`CheckpointsPanel.tsx:60-75`) and
  lists checkpoints across **all conversations in the project**
  (`CheckpointHistory.entries`), not just the current chat.
- AgentCore only snapshots path-bearing file-mutating tools
  (`CheckpointStore.snapshotToolNames`, `CheckpointStore.swift:157-163`). Shell commands
  that mutate files (`rm`, `mv`, formatters, codegen, builds) are not covered.
- Restore does not change the transcript or `engineHistory`; the model still remembers
  the undone turn and can re-apply it.

**OpenCode (complete):** `SessionRevert.stage` reverts **to a message boundary**
(`packages/core/src/session/revert.ts:23`, `plan` at `:98`):

- Collects files changed by assistant turns after the boundary from per-message
  snapshots, captures the current tree, restores selected files, and records
  `revert { messageID, snapshot, files }`.
- `clear` restores the pre-revert snapshot; `commit` accepts the revert and resumes from
  the boundary (`revert.ts:73`, `:90`).
- `Snapshot` is a content-addressed shadow-git tree of the workspace with restore/diff
  (`packages/core/src/snapshot.ts:50-68`, `:164`, `:242`), exposed through session RPC
  (`session.revert.stage` / `clear` / `commit`).

**Impact:** "rewind" is not a real rewind. Undoing an edit leaves the conversation
believing the edit happened, shell-created changes survive, and restoring can overwrite
newer manual edits without warning.

**Smallest completion slice:** tie checkpoints to the user turn / transcript message;
make `/undo`/`/rewind` stage a message-boundary rewind that also removes later messages
from the model history/transcript (or forks before the boundary); capture a pre-restore
snapshot for clear/redo; add conflict detection and optional single-file restore; scope
the panel to the current chat or clearly label it project-wide. Add tests for
shell-mutation handling and conversation rollback.

---

## 3. Existing chat folder is immutable — P1

**VibeCode2 (half):** new, forked, duplicated and fork-at-turn chats pick a root once
(`src/modules/session/workspace.ts:658-669`, `:765`, `:802`, `:836`). After creation there
is no way to attach a scratch chat to a project, move a project chat to another folder,
or change working directory:

- The workspace bridge exposes `session:put`, `session:delete`, `session:copy` (and get);
  there is no `session:move` / rebind handler (`src/main/workspace-ipc.ts:90-95`,
  `:310-360`).
- `sessionPutValid` rejects any record whose `projectRoot`/`workdir` does not exactly
  match its bound project, worktree, or scratch folder
  (`workspace-ipc.ts:256-280`), so even a renderer-side edit cannot rebind it.
- No model-facing `cd` tool exists.

**OpenCode (complete):**

- `SessionMove.move` resolves/validates a destination directory, updates
  `location`/`projectID`/`subpath`, handles idle direct moves and active step-boundary
  moves via the durable inbox, publishes `Moved`, and migrates child sessions
  (`packages/core/src/session/move.ts:43-181`).
- The `cd` tool changes a session's cwd (with external-directory authorization), takes
  effect next step, and reloads the destination's `AGENTS.md`
  (`packages/core/src/tool/plugin/cd.ts:36-90`).
- Cross-session `create` can start a session in an explicit existing directory.

**Impact:** the new per-scratch-chat folders are a dead end: an unbound chat can never be
promoted to a real project without starting over, and project chats cannot be relocated
or have their cwd changed.

**Smallest completion slice:** add `workspace:session:move` (target known project root
or folder), validate target inside bound/known roots, update session record and modes
key, reconnect the sidecar with preserved `engineHistory`, and expose "Move to folder…"
in the chat menu. Later add a model `cd` tool with external path approval and instruction
reload. Cover active-turn move waiting, worktree cleanup, and validation tests.

---

## 4. Automations are renderer-local and target the active chat — P1

**VibeCode2 (half):**

- Automation records live in `window.localStorage` under
  `vibecode2.automations.v1` (`src/modules/session/automations.ts:18`, `:71-88`).
- A renderer `setInterval` (30 s) schedules them only while the shell is open
  (`src/renderer/src/shell/WorkspaceShell.tsx:299-326`).
- Each due task is sent to `ws.activeSessionId ?? ws.sessions[0]`
  (`WorkspaceShell.tsx:301-303`; "Run now" repeats this at `:328-330`). Automations have
  no owning chat/project, so a scheduled prompt can run in a completely different
  workspace than intended.
- No run history, last outcome/output, retry, concurrency control, timezone, or
  recovery after reload beyond `lastRunAt`. The Settings copy explicitly says it runs in
  the active chat and is stored in window storage
  (`src/renderer/src/shell/EnginePanels.tsx:651-653`).
- `/loop` is only a prompt template asking the model to create an automation
  (`src/modules/composer/commands.ts:67-72`); `cron_*` AgentCore tools exist but are
  default-off extras and are not wired to this UI scheduler.

**OpenCode (complete):** `packages/core/src/automation.ts` is a durable service backed by
SQLite (`AutomationTable`):

- Records are owned by session/project/directory and carry triggers (at, every/interval, cron,
  event watch), lifecycle active/paused/done, run count, last run/outcome/output,
  next-due/retry (`automation.ts:145`, `:327-330`, `automation/lifecycle.ts:145-200`).
- A SQLite `LeaderLease` elects one scheduler per database, ticks/claims per run, and
  survives process restarts (`automation.ts:922`, `:1092-1104`).
- Supports pause/resume/run-now/remove, permission checks, per-directory disable, and
  event watches; runs wake the owning session rather than whichever session is active.

**Impact:** a timed prompt can edit/commit in the wrong project, automations disappear
with renderer storage, and there is no evidence a run happened.

**Smallest completion slice:** store automation records in the workspace store (or a
sidecar/main service) with a fixed `sessionId` + `projectId` + root; fire through that
chat's controller (open/reconnect if needed) and refuse if the project/session is gone;
persist run history/status; replace the renderer timer with a main-process scheduler;
make `/loop` call the real API. Test due-run targeting, disabled project, and app
restart.

---

## 5. Background jobs are live-only; completed work disappears — P1

**VibeCode2 (half):**

- `BackgroundJobManager` keeps jobs only in an in-memory dictionary
  (`Sources/AgentCore/Safety/BackgroundJobManager.swift`); `cleanup()` drops everything.
- Sidecar `jobs.list` calls `BackgroundJobManager.shared.listRunning()`
  (`sidecar/.../Sidecar.swift:558-575`) and returns only a 500-byte output preview.
- The UI polls every 3 seconds while the desk is ready
  (`src/modules/session/DeskView.tsx:461-478`), and `JobsButton` returns `null` when the
  list is empty (`src/modules/composer/JobsButton.tsx:47`). As soon as a job finishes it
  disappears; output beyond the preview and history cannot be reopened. Restarting the
  sidecar/process loses all jobs.
- Background subagents are represented only as a job row; there is no child-session
  transcript view. (The model does get a wake inject via `PendingWakeInject` from
  `BackgroundJobManager.publishCompletion` → `AgentLoop`, so completion wake is not the
  missing piece.)

**OpenCode (complete):** `Job` is a durable service:

- `Background` records include id, type, status
  `running|completed|error|cancelled`, timestamps, output/error, progress, recovery
  payload, notification ID (`packages/core/src/job.ts:37-52`, `:349-354`, `:873`).
- Rows persist in `JobTable`; `JobList.read` merges persisted rows with live jobs
  (`packages/core/src/job/list.ts:1-100`, `:120-130`); `job/recovery.ts` rehydrates
  unfinished work after a restart, and completed/error/cancelled rows remain queryable.
- Shell timeout automatically moves a foreground command to the background, full output
  goes to a file, and completion notices wake the owning session
  (`packages/core/src/tool/plugin/shell.ts:82-88`, `:104-127`, `:280-380`).
  Subagent jobs are real child sessions with their own history.

**Impact:** long builds/servers are untrackable once finished, output is lost, and a
sidecar restart silently drops the job list. Background subagent work is not inspectable
like OpenCode child sessions.

**Smallest completion slice:** persist job records (id, kind, command, status, timestamps,
output path/full output, conversation ID) in the workspace store or sidecar journal;
make `jobs.list` return recent completed jobs and add output retrieval; emit
`background.job.completed` over the protocol instead of relying on polling; retain a
child transcript link for subagents. Add restart/history UI tests.

---

## 6. Terminal is PTY-backed but not a terminal — P2

**VibeCode2 (half):**

- Main allocates a PTY on macOS via `/usr/bin/script -q /dev/null /bin/zsh -f`
  (`src/main/workspace-ipc.ts:571-603`), raw zsh fallback elsewhere.
- The panel renders raw chunks inside a `<pre>` (`TerminalPanel.tsx:78`) and its form
  sends `input + "\n"` only (`:56-66`): no keydown/raw mode, Ctrl-C/Ctrl-D, tab
  completion/escape sequences, alternate screen, mouse/paste, ANSI parsing, or resize.
- `TerminalPanel` stops the process when it unmounts (`:52`); there is one ephemeral
  terminal per drawer, no session list/persistence, and no send-output-to-composer. The
  only test asserts the initial markup (`tests/terminal.test.ts`).

**OpenCode (complete):** a real PTY service with process handles supporting
`onData/write/resize/kill`, session list/get/create/update/remove/attach, buffered
subscriber replay, and WebSocket ticket-auth handlers
(`packages/core/src/pty.ts:53-110`, `:196-316`; `packages/server/src/handlers/pty.ts`),
plus persistent PTY daemon/handoff (`packages/server/src/handlers/persistent-pty.ts`).
Codex CLI 0.176.0 reports `unified_exec_tty` as stable in `codex features list`.

**Impact:** interactive programs (vim, top, ssh, prompts, REPLs) render incorrectly or
cannot be driven; closing the drawer kills running work.

**Smallest completion slice:** keep the PTY backend but render with xterm.js (or a proper
terminal emulator), forward raw key events and resize RPCs, and keep terminal sessions in
main keyed by chat with list/close rather than killing on unmount. Add an interactive
fixture test (Ctrl-C, resize, prompt) and output-to-composer.

---

## 7. Steering / follow-up queue is one in-memory slot — P2

**VibeCode2 (half):**

- `DeskState.queued` is a single `string | null` (`src/modules/session/controller.ts:124`);
  a second busy send fails with `"A follow-up is already queued"`
  (`controller.ts:778-782`).
- `steer` stores one `pendingSteer` string (`:808-820`); `clearQueue` just nulls the
  single value (`:855-857`). There are no message IDs, per-item cancel/edit/reorder, no
  persistence across app close/reload (only renderer state survives a same-controller
  reconnect), and only one queued review block in the UI.
- `drainQueue` runs only in memory after `turn.finished` (`:1101-1107`, `:1143`).

**OpenCode (complete):** `SessionInbox` is a durable SQLite inbox with typed items
(user, compaction, move, synthetic), each with a session-scoped message ID:

- `Session.prompt` accepts `input.id ?? create`, calls `admission.reconcile`, and admits
  once (`packages/core/src/session/session.ts:173-208`); a reconciled duplicate never
  rings again.
- `SessionInbox.reconcile`/`admit` persist pending work and dedupe by ID
  (`packages/core/src/session/inbox.ts:167-224`); `list`, `cancel`, `steer`, `queue`
  mutate individual pending items, and promote handles steers mid-turn/queue idle
  (`inbox.ts:229-321`).
- Codex also has a persistent CLI queue (`codex queue --thread … --message …`).

**Impact:** a follow-up typed during a long turn is lost if the app closes/reloads,
only one can be staged, and individual queued items cannot be cancelled or redirected.

**Smallest completion slice:** replace the scalar queue with a durable inbox (main store
or sidecar journal) keyed by session + client message UUID, support multiple queued
items with list/cancel/steer/edit, restore on connect, and send a message ID for
idempotency. Tests for multiple queue entries, reconnect, cancel-one, and duplicate
delivery.

---

## 8. Session search and cross-chat context are split and basic — P2

**VibeCode2 (half):**

- Sidebar search invokes `searchConversations` (`src/main/workspace-ipc.ts:651-653`),
  which reads **every** stored session conversation synchronously, scans blocks
  linearly, stops at the first hit per session, and caps at 10 results
  (`src/modules/projects/search.ts:45-79`). No index, ranking, pagination, filters, or
  surrounding-hit list.
- The result row carries `blockId`, but the click handler only selects the session
  (`src/renderer/src/shell/Sidebar.tsx:246-259`) — it does not jump/scroll to the hit.
- `read_session_context` is registered in AgentCore and enabled by default in the
  Recommended tool set (`AgentCore/Tools/ToolRegistry.swift:155`,
  `ToolOffer.swift:18-26`), but it loads `ConversationStore.shared`
  (`ConversationSearch.swift:60`). The VibeCode2 sidecar never writes to AgentCore's
  `ConversationStore`; it persists via `PortableHistory` and the workspace store
  (`Sidecar.swift:688`, `:1057`; grep finds no `ConversationStore` in the sidecar). The
  tool therefore cannot see VibeCode2 chats, and there is no model-facing full-text
  search tool.
- Compaction summary boundaries preserve the UI transcript but there is no model tool to
  search/read pre-compaction messages.

**OpenCode (complete):**

- SQLite FTS5 virtual table with triggers for messages/parts/titles
  (`packages/core/src/session/search-index.ts:307-323`).
- `SessionSearch.search` uses BM25 ranking with scope/project/directory/session/
  subagent/time/sort/limit/offset filters, up to 3 matches per session
  (`packages/core/src/session/search.ts:22`, `:153-176`, `:216-283`).
- Model tools `opencode.session.search` + `opencode.session.read` return anchored pages
  and explicitly read history from before compaction
  (`packages/core/src/tool/plugin/session-search.ts:73-88`); cross-session tools can
  create/prompt other sessions.

**Impact:** search slows linearly with history and misses later hits in a session;
clicking a result does not show the match. The on-by-default model tool claims
cross-session retrieval but has no VibeCode2 backing store, so "continue that chat" /
`@chat` workflows fail.

**Smallest completion slice:** build a persistent FTS index over transcript blocks/turns
(main already has `node:sqlite` via `acp-events.ts`), return multiple ranked hits with
turn/block anchors, and scroll to the hit on click. Expose a sidecar tool/IPC against
VibeCode2's own store for model search/read (including pre-compaction blocks), or keep
`read_session_context` disabled until wired. Add tests for multiple hits, jump, and
pre-compaction access.

---

## 9. ACP / remote prompt admission is non-idempotent and in-memory — P2

**VibeCode2 (half):**

- `/acp` advertises streaming, load/resume/replay/fork, cancel and a bounded replay
  journal (`src/main/remote-ipc.ts:326-580`; `src/main/acp-events.ts`), but
  `session/prompt` ignores any client-supplied ID, generates a random `messageId`
  (`remote-ipc.ts:478`), stores the pending request only in the in-process `pending` Map
  (`:124`, `:503`, `:522`), and waits on the renderer promise (`:547`).
- A client retry of the same `session/prompt` starts a second turn (duplicate agent work
  and mutations). A renderer reload leaves the pending entry waiting on a request the new
  renderer never saw; an app quit drops the in-memory map. Either way the JSON-RPC/SSE
  caller hangs until the 5-minute timeout; `session/cancel` can only cancel `pending`
  entries in the current process (`:560-579`).
- `POST /api/message` is similarly fire-and-forget with a random response id.

**OpenCode (complete):** prompt admission is durable and idempotent:

- `Session.prompt` accepts `input.id ?? create` and calls `admission.reconcile` before
  admitting (`packages/core/src/session/session.ts:173-208`).
- `SessionInbox.reconcile` / `admit` serialize per session, persist in SQLite, return the
  first admission for a duplicate ID without re-ringing the doorbell
  (`packages/core/src/session/inbox.ts:167-224`); `cancel`/`steer`/`queue` operate by
  durable ID, and sessions recover pending work on restart.

**Impact:** remote/ACP clients that retry after a dropped response can duplicate tool
execution; reloading the UI loses in-flight requests and leaves clients hanging.

**Smallest completion slice:** accept a client request/message ID in `/acp`
`session/prompt` (and `/api/message`), persist admitted prompts in a journal/inbox before
forwarding to the renderer, dedupe retries by ID, resume/park pending requests across
renderer reload, and settle stale entries deterministically after restart. Test duplicate
prompt, dropped connection retry, reload, and cancel during pending.

---

## Checked and **not** counted as half-solutions

- **Project instructions / memory** — AgentCore loads the full root→cwd hierarchy
  (`AGENTS.md`, `CLAUDE.md`, `.cursorrules`, rules dirs, home rules) and VibeCode2 exposes
  the editor (`AgentSystemPromptComposer.swift:108-125`; `src/modules/projects/docs.ts`);
  this is complete enough, not half-wired.
- **Compaction** — held background summary, retention budget, manual `/compact`,
  fallback extractive/LLM path, visible transcript separator (`Sidecar.swift` compaction
  path, `blocks.ts:527-540`) are complete implementations; pre-compaction model access
  is covered under finding 8.
- **Permissions/sandbox** — modern Ask/Approve/Auto/Bypass-permissions modes, rule editor, Bypass permissions
  confirmation/restore, Seatbelt write-fence, private scratch folders are deliberate and
  implemented end to end (`DeskTools.swift`, `PolicyGuard.swift`, `EnginePreferences.swift`).
- **MCP lifecycle** — probe, OAuth/PKCE, tasks, approval routing and project-config
  hiding are implemented with tests (`tests/mcp-oauth.test.ts`, `mcp-tasks.test.ts`,
  `mcp-probe.test.ts`, `mcp-safety.test.ts`); no comparator gap found in this pass.
- **Plugin bundles** — declarative commands/agents/skills/hooks/MCP + managed executable
  tools with schema/timeout/sandbox/approval are implemented (`docs/PLUGINS.md`).
  Arbitrary JS plugin execution is intentionally not supported; that is a security
  boundary, not half a feature.
- **LSP diagnostics** — VibeCode2 has env-gated post-edit LSP comparison
  (`DiagnosticLSP.swift`), but OpenCode v2.6.7 itself has only TODOs for an LSP runtime
  (`packages/core/src/tool/plugin/edit.ts:280`, `write.ts:31`) and Codex CLI exposes no
  comparable LSP surface. Excluded because the comparator is not complete either.

## Recommended order of work

1. **Cancellation attribution** (P0, active user-facing bug).
2. **Session move/rebind** (P1, makes the new per-chat scratch folders useful).
3. **Message-aware rewind** (P1, makes `/undo`/`/rewind` truthful).
4. **Project-scoped durable automations** (P1, prevents wrong-chat execution).
5. **Durable background jobs + history** (P1).
6. **Terminal emulator + persistent sessions** (P2).
7. **Durable multi-item inbox** (P2).
8. **FTS search with jump + model tool** (P2).
9. **ACP idempotent/durable prompt admission** (P2).

Items 1, 2, 5, 7, and 9 share one architectural primitive: an explicit, durable
session-scoped control plane (cause-aware cancellation + inbox + job records) instead of
renderer/in-memory state. Doing that once would close several findings together.


---

## Remediation status — 2026-12-30

All nine findings were implemented in the remediation pass (VibeCode2 `main` + AgentCore
`1ce1a94` on `agentcore-safe-points`):

1. **Cancellation attribution** — AgentCore `AgentCancellationRegistry` + explicit
   `user`/`session_closed`/`shutdown`/`interrupted` causes; Sidecar sets cause before
   cancelling; shell/tool messages and tests distinguish user Stop from session close and
   shutdown (`AgentCancellationAttributionTests`, sidecar cancellation round-trip).
2. **Message-aware rewind** — AgentCore accepts host-assigned checkpoint turn IDs;
   Sidecar records pre-turn conversation boundaries, rewinds the latest turn's files +
   engine history + transcript via `session.rewound`, snapshots shell/execute_code
   workspace changes (including created-file tombstones), and saves a pre-restore backup
   checkpoint so a restore can be undone.
3. **Folder rebind** — `workspace:session:move`, workspace validation, controller
   `moveSession`, and Sidebar "Move to folder…" rebind chats to bound projects or private
   scratch, dropping old worktrees and carrying mode memory.
4. **Durable automations** — automations live in `automations.json` under the main store,
   are bound to a chat/project, tick from a main-process scheduler, record bounded run
   history/outcomes, and `/loop <prompt>` creates a real hourly automation for the active
   chat.
5. **Durable background jobs** — Sidecar persists job history/output per chat under
   `.vibecoder/jobs/`, emits `background.job.completed`, reloads completed/interrupted
   rows after restart, and the Jobs surface shows persisted output.
6. **Real terminal** — main runs a persistent Python PTY helper with resize control;
   TerminalPanel renders with xterm.js, forwards raw keys/resize, replays buffered output
   on reopen, and keeps the PTY alive when the drawer is hidden.
7. **Durable multi-item queue** — composes multiple queued follow-ups with stable ids,
   per-item steer/remove, durable persistence in the session record, and restore on
   reconnect/relaunch.
8. **FTS search + cross-chat tools** — main maintains a SQLite FTS5 index (`search.sqlite`)
   updated on conversation writes/deletes/copies; search returns multiple ranked block
   hits with turn anchors and the sidebar jumps to the hit turn; Sidecar overrides
   `read_session_context` against the real workspace store and adds `search_sessions`.
9. **Idempotent ACP/API admission** — SQLite prompt admission table with first-admission-
   wins dedupe, shared in-flight waiters, replay of completed results on retry, conflict
   detection for reused IDs, and startup recovery of orphaned running prompts; API
   messages accept an `Idempotency-Key`/`messageId`.

Verification: `npm run check` **502/502 tests**, scripted `npm run bench` **35/35**,
AgentCore `swift test` **1831/1831**, sidecar round-trip **90/90** (included in check),
Electron smokes `sessions`, `settings`, `permissions` PASS, packaged app + `verify`.
