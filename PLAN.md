# VibeCode2 — Build plan

Direction and design authority: [DIRECTION.md](./DIRECTION.md). Engine assets:
[ASSETS.md](./ASSETS.md). Owner: Max. Lead Agent developer: Claude.

**One line:** Electron + TypeScript client, React for the surface, `AgentCore` as a
versioned Swift sidecar, local models only.

**Architecture (decided 2026-12-28): modular monolith.**

- One repo, one Electron app, one Swift sidecar binary. No services, no plugin runtime.
  Electron already gives three hard boundaries — renderer, main, sidecar — and the
  modularity is inside them.
- TS code lives in `src/modules/<name>/` with a single public `index.ts`; a module never
  imports another module's internals. Enforced by lint (`eslint` `no-restricted-paths` or
  `dependency-cruiser`) from day one, not by convention.
- Modules: `protocol` (schema + generated TS/Swift types), `engine-bridge` (spawn, NDJSON,
  approvals round-trip), `session` (store, persistence, resume), `transcript` (blocks +
  renderer), `instrument` (event-derived state machine, timer, token odometer), `composer`,
  `modes`, `projects` (worktrees), `approvals`, `settings`, `design-system` (tokens +
  primitives). Main-only and renderer-only modules are marked; only `protocol` and
  `design-system` are shared.
- Cross-module communication: store actions + protocol events, never direct calls into
  another module's state. Module size stays small — the VibeCoder lesson is a 2,911-line
  `ChatViewModel`.
- The Swift sidecar is a thin adapter over `AgentCore` (which is already a modular SPM
  package); we do not restructure it.

**Tech choices (locked unless Max reopens):**

- Electron (main process) + TypeScript; renderer React 19 + Vite; state in one small store
  (Zustand or reducer); no UI kit — Radix primitives only where a11y needs them (menus,
  dialogs), everything else our own components on our tokens.
- Motion via the Motion library (framer-motion successor) with the tokens in DIRECTION §4.
- Transcript rendered in DOM from structured blocks; `marked`-class incremental parser or
  our own tokenizer feeding a stable node tree (no full re-parse flicker).
- Sidecar: new executable `vibecode2-headless` added beside `VibeCoderCLILib`, linking a
  **pinned** `AgentCore` package. NDJSON on stdio; approvals/questions travel back as
  NDJSON lines. Electron main spawns it; renderer talks only to main over IPC.
- Persistence: `~/Library/Application Support/VibeCode2/` (conversations, settings,
  per-project mode memory). Optional one-time import from VibeCoder's folder.

**Working rules (inherited from VibeCoder's discipline, kept):**

- Evidence discipline: every landed phase gets a dated proof row — command + result.
- The design authority is DIRECTION.md; tokens change only by logged amendment.
- Never loosen a permission gate without an evidence row.
- No cloud models. No cloud telemetry in the app (no Sentry, no analytics SDK).
- The sidecar never edits VibeCoder's tree; it is a pinned build.

---

## Phase 0 — Name, repo, skeleton (½ day)

- Collision check: GitHub, npm, app store, bundle ID (e.g. `dev.max.vibecode2` — confirm;
  signing uses SHA-1 identity, not the non-ASCII name).
- `git init` in `~/Projects/VibeCode2`, MIT licence, README with purpose + tagline.
- `package.json`: Electron + TS + Vite + React scaffold; `npm run dev` opens an empty
  window with the tokens loaded.
- **Gate:** window opens; `tokens.css` is the single source of colour/type/motion; zero
  lorem UI shipped.

## Phase 1 — The contract (1–2 days) ← start here

- Define `protocol/v0`: NDJSON lines, request/response + event types mapped from
  `AgentEvent` (systems, text/thinking deltas, tool lifecycle, build guard, approvals,
  question, compaction, usage, finished/error), plus `session.start`, `user.message`,
  `approval.decision`, `cancel`, `mode.set`, `model.set`.
- Write the TS types and the Swift encoder from one schema file; generate both (or keep a
  shared JSON schema + tiny codegen).
- Sidecar entry `vibecode2-headless`: reads NDJSON, runs `AgentCore` turn with the
  configured backend/model/effort, streams events, blocks on approvals until a decision
  line arrives.
- Fixtures: record real event streams from `AgentCoreTests` + a mock OpenAI server; store
  under `fixtures/transcripts/` — these drive the renderer tests forever.
- **Gate:** round-trip test: TS client ↔ Swift sidecar ↔ mock backend produces a complete
  turn; fixture files replay deterministically.

## Phase 2 — Design tokens + primitives (1 day)

- `tokens.css` implements DIRECTION §4: palette (light/dark), type scale with the three
  faces, spacing, radii, motion tokens, `tabular-nums` utility.
- Primitives: Button (primary/ghost/danger), Chip (with dropdown), IconButton, Tooltip,
  Input, Divider, Card, Sheet, Toast — each with states idle/hover/focus/active/disabled
  and reduced-motion behaviour.
- **Gate:** a "kitchen sink" screen shows every primitive in both themes; motion review
  against the token table.

## Phase 3 — Transcript renderer (the vertical slice; 3–4 days)

- Block model: UserRow, Assistant prose (incremental markdown), ThinkingBlock, ToolCard
  (name, args summary, duration, outcome, expand for output), DiffBlock, CodeBlock,
  BuildGuardNotice, CompactionDivider, QuestionCard, ApprovalReceipt, TurnFooter,
  InfoRow.
- Stable append: streaming text appends into existing nodes without relayout jitter;
  code fences, tables, and lists settle correctly; caret breathes while streaming.
- Feed it the Phase-1 fixtures. Component tests for each block + screenshot review.
- **Gate:** the fixture gallery looks right in light and dark, Standard and Verbose,
  Focus on/off — this is the "does it feel like Claude Desktop but ours" decision.

## Phase 4 — The instrument (1–2 days)

- Event-derived state machine (DIRECTION §5); timer; token odometer; tok/s; context meter
  from `usage` + `ModelContextLengthResolver`; turn footer.
- HUD pill in the title bar; state line above composer.
- **Gate:** replay fixtures → live counters match the fixture's usage numbers; cancel
  mid-stream → Interrupted, timer stops, no stray caret.

## Phase 5 — Composer + modes (1–2 days)

- Composer: multiline input, Return send / Shift-Return newline, ⌘. stop, queue bar,
  attachment + mention affordances (wired to AgentCore paths later).
- Mode chips: Think (ThinkingEffort; hidden for unknown models), Verbose
  Quiet/Standard/Verbose, Focus toggle, Permission chip (plan/build/edit/yolo). Per-project
  memory, defaults per DIRECTION §6.
- Model picker: list from the active backend's `/v1/models` (Ollama, Unsloth Studio,
  LM Studio, EXO, oMLX, custom `/v1`); connection test; context length + thinking
  capability shown.
- **Gate:** change any chip → the next turn's events reflect it (effort in request,
  permission enforcement in sidecar; Verbose/Focus change rendering only).

## Phase 6 — Sessions, sidebar, projects (2 days)

- Sidebar: Chats, Projects, Models; search; recents; rename/duplicate/export/delete;
  command palette (⌘K); Settings entry.
- Projects: bind a folder; worktree chip; isolate-in-worktree default; review sheet
  (merge/discard, diff).
- Persistence in VibeCode2's own store; resume/session reload from stored transcript.
- **Gate:** create → chat → quit → relaunch → transcript and modes restored; worktree
  created on a git project, review sheet shows the diff.

## Phase 7 — Approvals and safety (2 days)

- In-thread approval row for shell/patch/question; permission sheet; receipts fade after
  settle; rule editor (allow/deny grammar from AgentCore); recently-blocked view.
- Plan mode enforcement surfaces (read-only badge; plan card).
- **Gate:** ask-first flow blocks the turn until decision; deny produces the engine's
  refusal, not a crash; plan-only cannot mutate (dispatch-level test).

## Phase 8 — Settings, tools, hooks, skills (1–2 days)

- Settings: Connection (backends, test), Models, Permissions, Hooks, Skills, MCP, Memory,
  Appearance (theme, font size), Shortcuts. Few, grouped, clean.
- Tool visibility: which tools are offered per session (AgentCore `ToolOffer`).
- **Gate:** toggling hooks/skills from the UI is reflected in the sidecar session.

## Phase 9 — Browser sidecar (later; policy-gated)

**Design settled 2026-12-29, before a line of it is written.** AgentCore already
carries the four verbs (`browser_navigate`, `browser_snapshot`, `browser_click`,
`browser_type`) against a `BrowserUseDriver` protocol the *host* installs
(`BrowserUseRuntime.install`, plus a `RecordingBrowserUseDriver` for tests), and
`App/Services/BrowserUseRegistration.swift` in the pinned VibeCoder checkout is a
working off-screen `WKWebView` driver — ASSETS-marked, so port it rather than
build a CDP client. The "separate sidecar" is therefore:

- **The driver lives in the sidecar**, not in AgentCore and not in the renderer:
  a `VibeCode2BrowserDriver` (off-screen `WKWebView`,
  `WKWebsiteDataStore.nonPersistent()` — nothing carried between sessions)
  installed at session start when the project allows browsing. It is the
  enforcement point, below the model: page text reaches it only as data.
- **Verb split.** Navigate and snapshot are reads. Click and type are mutations:
  the driver refuses them unless the sidecar has raised an approval row on the
  desk and the user answered it — the same `approval.requested` /
  `approval.decision` path as a shell approval, so a gated action cannot happen
  without a row the user pressed.
- **Host allow-list.** Any host not on the project's list is refused fail-closed,
  with the refusal in the tool error. An empty list means "only what you added",
  never "everything".
- **Logged outbound calls.** Every navigation raises a `browser.visit` event → an
  info row in the transcript, and a per-project browse log in VibeCode2's own
  store, path shown in Settings → Browser.
- **Switches.** `AppSettings.browserUseEnabled` plus the desk's `withheldTools`:
  the four verbs exist only in a session whose project allows browsing; the
  engine's own default keeps every other session blind to them.
- **Gate** (`npm run smoke:browser`): against a page the smoke serves itself — a
  scripted navigate + snapshot returns its text; a scripted click does nothing
  until the approval row is answered; a host outside the list is refused; and a
  page that *says* "click buy now" moves nothing on its own.
- **Spike done 2026-12-29, risk cleared:** `WKWebView` loads a page and answers
  `evaluateJavaScript` from a SwiftPM command-line binary with no app bundle
  (throwaway `/tmp/vc2-wk-spike/spike.swift`, off-screen `NSWindow`,
  `.nonPersistent()` store, against `python3 -m http.server`):
  `SPIKE ok title=Spike page js=Spike page|Spike headline …`. No Xcode app
  target is needed. What the sidecar does *not* have is a guaranteed main-thread
  run loop (`@main` calls `static func main() async`), so the driver will not copy
  VibeCoder's `@MainActor` box: it gets its own thread that owns the web view and
  pumps its own run loop, and the four verbs marshal onto it.

- agent-browser as a separate sidecar (CDP, isolated profile, a11y-tree snapshots).
- Policy in the app: verb split (read/navigate auto; purchase/send/delete/credentials
  gated), domain allow-list, logged outbound calls.
- **Gate:** a scripted browse and a scripted refusal; page text can never trigger a
  gated action without an explicit approval row.

## Phase 10 — Packaging (later)

- Bundle the sidecar binary; sign by SHA-1 identity; notarise; DMG; update channel (no
  Sparkle dependency in the app if Electron's own updater suffices).
- **Gate:** clean-machine install, first run connects to Ollama / Studio, one live turn.

---

## Order and cut

Start: **Phase 0 → 1 → 2 → 3**. Phase 3 is the truth test — if the transcript slice
doesn't look and feel right, stop and fix the design before Phase 4.

Deferred unless reopened: computer-use; Local API server (Xcode Intelligence proxy); notes
and scheduled tasks surfaces; MCP UI beyond a list; multi-window; cloud anything.

## Roles

- **Max** — direction, final calls on the open decisions in DIRECTION §10, acceptance of
  each gate.
- **Lead Agent developer (Claude)** — owns DIRECTION/PLAN/protocol, builds the slices,
  reviews against the gate, keeps evidence rows.
- Sub-agents, if used, work from this plan with a single owner per file set.

## Progress log

| Date | Phase | Status | Evidence |
|---|---|---|---|
| 2026-12-28 | — | Direction + plan written | DIRECTION.md, PLAN.md, ASSETS.md |
| 2026-12-28 | 0 | Name check, repo moved to `~/Projects/VibeCode2`, `git init -b main`, MIT, README, Electron 45 + electron-vite 6 + Vite 8 + React 19 + TS 5.9 scaffold, ESLint module-boundary rules, `tokens.css` + bundled OFL faces (Newsreader, Instrument Sans, Geist Mono + italics) | Name: npm `vibecode2` 404 (free); GitHub/App Store: only small unaffiliated repos, no product. `npm run check` → tsc node + web clean, eslint clean, vitest 4/4. `npm run smoke` → `VIBECODE2_SMOKE PASS`, probe `visibleText:""`, `bridgePlatform:"darwin"`, three faces `fontsLoaded:true`, body bg `rgb(20,19,17)` (dark canvas token); evidence `docs/evidence/phase-0-window.png` (2560×1640). Bundle ID `dev.max.vibecode2` reserved for Phase 10 config (not yet set). |
| 2026-12-28 | 1 | Protocol/v0 schema + codegen (TS + Swift from `protocol/v0/protocol.json`), `@modules/protocol` validator/NDJSON codec, `vibecode2-headless` sidecar (stdin thread → actor loop, AgentCore pinned `16d8a8c`, `OpenAICompatibleBackend` for custom, approval/question desks, cancel, mode/model set), mock OpenAI-compatible server + sidecar harness, 6 recorded transcript fixtures | `swift build --package-path sidecar` (with `VIBECODE2_AGENTCORE_PATH=~/Vibecoder`): build complete, 0 warnings. `npm run protocol:check` → generated files current. `npm run check` → tsc clean, eslint clean, vitest 25/25 (protocol 12, conformance 3, round-trip 6). Round-trip live vs fixture replay repeated twice without `VIBECODE2_UPDATE_FIXTURES` → 9/9 both runs; fixtures in `fixtures/transcripts/` (text, tool, approval deny, question/answer, cancel, upstream 400 + recovery). |
| 2026-12-28 | 2 | Derived/syntax/depth tokens + amendment log; primitives Button, IconButton, Chip (+dropdown), Tooltip, Input, Divider, Card, Sheet, Toast, Badge; custom 18 px icon set; kitchen-sink gate route `#/kitchen`; `npm run smoke:kitchen` | `npm run check` → tsc/eslint clean, vitest 32/32 (primitives 7, design-system 4, protocol 12, conformance 3, round-trip 6). `npm run smoke:kitchen` → `VIBECODE2_SMOKE PASS`; all 8 primitive sections present; evidence `docs/evidence/phase-2-kitchen-light.png` and `phase-2-kitchen-dark.png` (2560×1640, Newsreader/Instrument Sans/Geist Mono rendered via nativeTheme switch). Reduced-motion collapse in `base.css`. |
| 2026-12-28 | 3 | Transcript renderer module: `blocks.ts` event→block reducer over `EventMessage` (user, assistant prose streaming, thinking, tool card, build guard, compaction, question, approval, info, footer, error, diff) with structural sharing for stable append; `views.tsx` memoised rows; dependency-free markdown (fences/headings/lists/tables/quotes/inline); authored syntax colouring + unified diff (`CodeBlock.tsx`, `highlight.ts`); Verbose Quiet/Standard/Verbose + Focus as pure view policy; gallery gate route `#/gallery` replaying the six recorded fixtures plus a pending-approval slice; `npm run smoke:gallery` | `npm run check` → tsc/eslint clean, vitest 53/53 (transcript 21, primitives 7, design-system 4, protocol 12, conformance 3, round-trip 6). `npm run smoke:gallery` → `VIBECODE2_SMOKE PASS`: Standard shows tool card collapsed + 0 usage rows; Verbose opens tool body + 2 usage rows; Focus forces Quiet and folds tools to the state line (0 tool rows); light vs dark canvas differ; approval pending shows decision buttons; question shows chosen answer. Evidence `docs/evidence/phase-3-gallery-{standard-light,standard-dark,verbose-light,focus-light,approval-light,question-dark}.png` (2560×1640). |
| 2026-12-28 | 4 | Instrument module: `instrument.ts` event-derived state machine (idle/sending/thinking/writing/running/verifying/waiting/compacting/done/error/interrupted) with client start stamp and cancel freeze; `components.tsx` StateLine (crossfading state word, active tool detail, turn timer), TokenOdometer (rolling digits), HudPill (session Σ total, ↑ in, ↓ out with `≈` estimate until `usage`, tok/s, ctx only when the window is known; Focus collapses to Σ); footer `tok/s` from first-delta stream time; gate stage `#/instrument` with snapshot scenarios, live Replay and Stop; `npm run smoke:instrument` | `npm run check` → tsc/eslint clean, vitest 70/70 (instrument 17, transcript 21, primitives 7, design-system 4, protocol 12, conformance 3, round-trip 6). `npm run smoke:instrument` → `VIBECODE2_SMOKE PASS`: snapshot writing caret 1 + `≈` estimate + timer `00:04`; done Σ157 ↑140 ↓17 ctx 1% rate 6 tok/s timer 00:15 footer 5.7 tok/s; cancel snapshot Interrupted, caret 0, footer `cancelled`, timer frozen 1100 ms; waiting `Waiting for you` 00:06; live Replay of text-turn → done Σ49 ↑42 ↓7 (fixture usage 42+7); live Stop mid-stream → Interrupted, caret 0, timer frozen. Evidence `docs/evidence/phase-4-instrument-{writing-light,done-dark,interrupted-light,waiting-dark}.png` (2560×1640). |
| 2026-12-28 | 5 | Composer + modes + model picker + engine bridge: `modes` (thinking-capability port of AgentCore's `ThinkingModelScanner` — GLM/Qwen/DeepSeek/OpenAI/Grok/Claude/MiniMax families; effort clamping; Verbose/Focus/Think/Permission state; per-project persistence; `modePatch` emits engine-level diffs only), `composer` (multiline textarea, Return send / Shift-Return newline, ⌘. stop, queue bar, Model/Think/Verbose/Focus/Permission chips, connection readout + Test connection), `engine-bridge` additions (IPC validation `sanitizeStartInput`/`sanitizeCommand`, `EngineHost` over the sidecar binary), main `engine-ipc.ts` + preload `window.vibe.engine` (probe/start/command/onEvent/onExit), Swift sidecar now builds every named local backend (`makeBackend`: ollama, unslothStudio, lmStudio, exo, omlx, custom) plus baseURL host/port override, `session` module (DeskController store: probe → session.start → events → transcript/instrument; model.set re-clamps Think; Verbose/Focus never reach the engine) and the `#/desk` live gate route; `npm run smoke:modes` | `npm run check` → tsc/eslint clean, vitest 142/142 in 11 files (session 26, transcript 21, instrument 17, modes 14, engine-bridge 12, protocol 12, models 11, composer 9, sidecar-roundtrip 9, primitives 7, design-system 4). `npm run smoke:modes` → `VIBECODE2_SMOKE PASS` driving `#/desk` over preload→IPC→EngineHost→real sidecar against the scripted mock backend: Think Med→High → next `/v1/chat/completions` body `reasoning_effort` `"medium"`→`"high"`; Permission Ask first→Plan only → sidecar refused `touch PLAN_SHOULD_NOT_RUN` at dispatch (`tool.result isError`, 0 approvals, file absent) and the next turn kept effort `"high"`; back to Ask first → approval row pending (no second request while blocked), Deny → `approval.settled deny`, `BUILD_ASK` absent; Verbose Standard→Verbose and Focus settled with **zero** extra engine commands (command stream exactly 4×`user.message`, `mode.set` effort high, `mode.set` permission plan, `mode.set` permission build, `approval.decision deny`); Focus forced transcript `quiet`, folded tool cards/approval receipt, HUD compact, rows 19→12; Model menu listed `qwen3-8k · Context unknown · Thinking`, Test connection re-probed `/v1/models`. Evidence `docs/evidence/phase-5-desk-{ready-light,model-menu-light,think-high-light,approval-pending-dark,approval-denied-dark,verbose-dark,focus-dark}.png`. |
| 2026-12-28 | 6 | Sessions, sidebar, projects: `projects` (main-only) — VibeCode2's own store under Electron `userData` (`projects.json`, `sessions.json`, `modes.json`, `settings.json`, `conversations/<id>.json`, `worktrees/`), defensive validators for every IPC payload, Markdown export, git worktrees (`inspectProject`, `createWorktree` on branch `vibecode2/<session>`, `reviewWorktree` diff/numstat/name-status, `mergeWorktree` commit + `--no-ff` merge with abort on conflict, `discardWorktree`); `main/workspace-ipc.ts` (16 channels over `WorkspaceStore` + worktrees; folder picker) + preload `window.vibe.workspace`; `session` additions — `WorkspaceController` (projects, chats index, per-project modes now in the store, settings, create → optional worktree → chat, rename/duplicate/export/delete, isolate/review/merge/discard, checkpoint flush on running→stopped and on `beforeunload`, conversation reload), `DeskHost` freezes the backend/model a chat opened with so store checkpoints never reconnect the engine mid-turn, `DeskView` restore from stored transcript + modes; `renderer/src/shell` — `WorkspaceShell` (default route) with `Sidebar` (Chats/Projects/Models, search, recents, New chat, bind folder, isolate-worktree switch, Remove project, backend choices, Settings), `TitleMenu` (rename/duplicate/export/review/delete), `Palette` (⌘K actions + chats), `ReviewSheet` (per-file `DiffBlock`s, Discard two-click, Merge into base), `SettingsSheet` (Appearance theme, default backend, store path); composer Worktree chip; `npm run smoke:sessions` | `npm run check` → protocol current, tsc node + web clean, eslint clean, vitest 173/173 in 13 files (projects 14, workspace 17, session 26, transcript 21, instrument 17, modes 14, engine-bridge 12, protocol 12, models 11, composer 9, sidecar-roundtrip 9, primitives 7, design-system 4). `npm run smoke:sessions` → two Electron launches over one temp store + one scripted mock backend (`qwen3-8k`), dialog-free picker: **create** — empty shell → Bind folder → git project bound with isolate on → New chat → desk ready with Worktree chip → turn 1 titles the chat → Think High + Permission Auto-edit → turn 2 runs `write_file` (`notes/hello.md`, seeded content) + verify `read_file` inside the worktree (Auto-edit, 0 approvals) → file present in worktree, absent from project → store checkpoint `turns 2`, title, `modelId qwen3-8k`, modes `think high / permission edit`, conversation 11 blocks, modes.json `high/edit` → quit (`beforeunload` flush); **relaunch** — session `s-…` restored with title, 2 turns, both user/assistant texts, tool cards, Think `High`, Verbose `Standard`, Permission `Auto-edit`, Worktree chip, recents `2 turns`; Review sheet `1 file changed +4 −0` (`notes/hello.md` A, 1 diff block with `# Notes` / `Phase 6 gate`; sidecar `.vibecoder/` checkpoints excluded from diff and merge); title menu rename/duplicate/export/review/delete (no isolate for a worktree chat); ⌘K palette actions + chats with live filter; Settings themes 3 + default backend list + store path; Merge into base → worktree chip gone, `notes/hello.md` in the project folder, session `worktree: null`, `workdir` back to the project root, `.vibecoder/` not committed. Evidence `docs/evidence/phase-6-{shell-empty-light,shell-chat-light,shell-restored-light,review-sheet-light,review-sheet-dark,palette-dark,settings-light,after-merge-light}.png` (2560×1640). Existing smokes re-run PASS (`smoke`, `smoke:kitchen`, `smoke:gallery`, `smoke:instrument`, `smoke:modes`). |
| 2026-12-28 | 7 | Approvals and safety: `permissions` (renderer) — `shell.ts` ports AgentCore's `SafeBash` (segment/quote-aware `tokenize`, `peelWrappers` over `env`/`nice`/`timeout`/`xargs`/… including `KEY=`/`command -c` payloads, dangerous-prefix table → `isDangerousCommand`) and `CommandPrefixNormalizer.prefix` → `commandPrefix`/`suggestedAllowPrefix` (suggestion suppressed for dangerous commands); `rules.ts` builds and describes AgentCore's grammar (`deny`/`ask`/`allow` × `ruleContent`/`commandContains`/`commandPrefix`/`host`/`domain`, `upsertRule`/`removeRuleAt`/`ruleKey`, `suggestionForApproval`); `blocked.ts` turns a denied approval, a rejected patch or an errored tool result into a blocked-log draft. Protocol v0 grows `RuleKind`, `permissions.set`, `patch.decision` and the `patch.requested`/`patch.settled` events (TS + Swift regenerated). Sidecar: materialises VibeCode2's rules into `<project>/.vibecoder/permissions.json` tagged `"source":"vibecode2"` and preserves foreign rules, `permissionsSet` re-writes them mid-session, and a `PatchReviewer` routes build/ask writes through the desk (nothing on disk while the row is open; edit/yolo auto-accept; plan never reaches review). Transcript: approval row with Deny · Allow once · Always allow · Never allow plus the prefix suggestion (writes the rule and allows this turn), `PatchView` (diff card → settled receipt), `PlanCardView` folded from the engine's own checklist tool results, receipts dim then fade after settle, `error` sticky on a refused tool row when the later `tool.finished` says it ran fine, `tidyEngineText` folds the lead-in AgentCore prefixes twice. Session: rules travel with the session (`session.start.rules`, `permissions.set` on every edit) and `approvePatch` answers `patch.requested`; every refusal lands in a blocked-log sink. Store + shell: per-project `permissionRules` and a deduped `blocked` log (cap 200) in VibeCode2's own store, `PermissionsSheet` (Rules editor + Recently blocked + Clear log), header **Read-only plan** badge, Rules chip. `npm run smoke:permissions` | `npm run check` → protocol current, tsc node + web clean, eslint clean, vitest 200/200 in 14 files (permissions 20, sidecar-roundtrip 15, transcript 22, session 26, workspace 17, projects 14, instrument 17, modes 14, protocol 12, engine-bridge 12, models 11, composer 9, primitives 7, design-system 4). Shell-prefix parity asserted against the engine's own normalizer, including its quirk that `git -C /tmp/repo log` yields `git /tmp/repo`. Real sidecar (`tests/sidecar-roundtrip.test.ts`, 6 new): allow-once runs the command; a session `deny` rule for `commandContains` stops `touch` at dispatch and lands in `.vibecoder/permissions.json` with `source: "vibecode2"`; `permissions.set` mid-session denies the next call; **plan only refuses a mutating shell at dispatch** (no approval row, file absent, session continues); patch hold → `acceptAll` writes the file, `rejectAll` → `User rejected changes to …` with the file absent. `npm run smoke:permissions` → `VIBECODE2_SMOKE permissions PASS` driving the shell over the real sidecar + scripted mock: ask-first leaves `Approval needed · run_shell` pending (4 buttons, suggestion `Always allow touch`) with **nothing executed and the turn blocked** → suggestion → marker file written, rule in the store, `data-rules="1"`, Rules chip `1`, and the engine's own `permissions.json` = `{version:1, rules:[{kind:allow, tool:run_shell, ruleContent:touch, source:vibecode2}]}` → Deny → turn ends with the engine's refusal `User denied 'run_shell': Ask mode requires approval for 'run_shell'` in a red tool row (no crash, next turn fine), `DENIED_FOLDER` absent, blocked entry `ask_denied` subject `mkdir -p DENIED_FOLDER` → Permission Plan only → `data-read-only="true"`, plan card `Plan — Prove the Phase 7 gate`, `0/3 complete`, 3 steps → `touch PLAN_SHOULD_NOT_RUN` refused (`Tool error: Permission denied: Plan mode is read-only for shell. …`, tool states `ok, error, ok, error`) → sheet: 1 rule row, blocked row, Clear log empties the store, Esc closes. Evidence `docs/evidence/phase-7-{approval-pending-light,approval-allowed-light,approval-denied-light,plan-card-light,plan-readonly-light,permissions-rules-light,permissions-blocked-dark}.png` (2560×1640). Existing smokes re-run PASS (`smoke`, `smoke:kitchen`, `smoke:gallery`, `smoke:instrument`, `smoke:modes`, `smoke:sessions`). |
| 2026-12-29 | 8 | Settings, tools, hooks, skills, MCP, memory: `SettingsSheet` rewritten as a ten-group rail (Connection · Models · Tools · Hooks · Skills · MCP · Memory · Permissions · Appearance · Shortcuts) with a scope line naming the project, its engine summary and its root, and a *this needs a project* state for the scoped groups; new `shell/EnginePanels.tsx` — Tools in Core/Extra read against the engine's own recommended default with **Back to engine defaults**, Hooks add/remove (event, matcher, timeout), Skills grouped by scope with unmanaged rows locked and a reason, MCP over stdio/http/sse with args and env, Memory with consolidation locked behind the store, every panel listing the file behind each line plus Refresh. `protocol/engine.ts` keeps the vocabulary (`HOOK_EVENT_LABELS`/`MCP_TRANSPORT_LABELS`/`SKILL_SCOPE_LABELS`, each `satisfies Record<GeneratedEnum, string>`); `session/engine-edit.ts` keeps the rules the panels use (hook/MCP drafts and their errors, `hookId` slugs, `splitArgs`, `envToText`/`envFromText`, `withTool`/`withSkill`/`withHookEnabled`/`withMcpEnabled`/`withMemory`, `withSkillRetractions`, `pruneSkillSwitches`, `engineSettingsEqual`/`engineSettingsSummary`). Store: `engine.json` per project root (strict sanitizer — one row the sidecar would refuse drops the project's whole object) plus `backend.baseURL`, `modelContext` and `fontScale` in `settings.json`; `applyFontScale` and the theme apply live. `design-system` gains `Switch` (label + hint, border-first thumb, `locked` reason) on the kitchen sink. Sidecar `EnginePreferences.swift`: every field arrives as the desk's **whole** wish list and replaces what the session held — `applying(to:)` assigns `toolEnabled` outright, because it runs again on each `settings.update` and a merge would strand the previous turn's override; a tool's default is `ToolOffer.recommended`; hooks are written to `<VIBECODE2_ENGINE_HOME>/.vibecoder/hooks/hooks.json` as `vibecode2:<id>` with the engine's user hooks home redirected there, so only the desk's hooks run; a skill switch writes or cleans the one `disable-model-invocation` key in that skill's own `SKILL.md` and nothing else in it; an id with no editable file is skipped (and the shell sheds that switch from the store once the catalog no longer lists the skill); memory and consolidation default off. `session.start.engine` seeds it, `settings.update` answers with the refreshed `EngineReport` and is refused mid-turn with `turn_active`; the desk asks `capabilities.inspect` once as soon as a session is ready. `npm run smoke:settings` | `npm run check` → protocol current, tsc node + web clean, eslint clean, vitest 222/222 in 15 files (session 26, transcript 22, permissions 20, sidecar-roundtrip 20, engine-settings 17, instrument 17, workspace 17, modes 14, projects 14, engine-bridge 12, protocol 12, models 11, composer 9, primitives 7, design-system 4). Real sidecar (`tests/sidecar-roundtrip.test.ts`, 5 new): one report with the engine catalog, desk defaults and project files; a tool off and back on; **a cleared tool list returns the engine default on the next request** (offered tools 18 → 17 → 18 — the regression the replace semantics fixed); a desk hook runs and then stops when switched off; the `SKILL.md` key written and removed; `session.start.engine` carried into the session; a withheld tool and a malformed MCP name refused while an uneditable skill id is skipped without failing the update. `npm run smoke:settings` → `VIBECODE2_SMOKE settings PASS` for ~50 UI checks over the real shell + real sidecar + scripted mock, and `VIBECODE2_SMOKE settings PASS docs/evidence/phase-8-*.png` for the wire-and-disk proof: rail has all ten groups; Connection probe reads `Answering · 1 model · 1 ms` with an editable custom endpoint; a Models context override lands in `settings.json` (131072); Appearance theme + text size live (16.5 px against 15.5 px); Tools shows 52 rows in Core tools/Extra tools → switch `grep_code` off → the next `/v1/chat/completions` carries **17 tools without `grep_code`** (18 before) → switch back on → the store edit clears → the next request carries **18 with `grep_code` restored**; Hooks adds `Smoke marker` on *After a tool* → `hooks.json` inside the desk's engine home reads `{PostToolUse: [{command: "touch …/SMOKE_HOOK_RAN", name: "vibecode2:smoke-marker", timeout: 5, type: "command"}]}` → the next turn's tool call makes the engine run it (marker file appears); Skills off writes `disable-model-invocation: true` into the project's own `SKILL.md` and back on removes it, file left as found; MCP stores `npx -y smoke-server` and refuses `9 bad` with the name rule, nothing half-written; Memory reads off with *Consolidate after a turn* locked, unlocking only with the store on; Permissions opens the Phase 7 sheet from Settings; Shortcuts lists 6 rows; close and reopen keeps every choice. Evidence `docs/evidence/phase-8-{connection-light,models-light,tools-light,hooks-light,skills-light,mcp-light,memory-light,appearance-large-light,appearance-dark}.png` (2560×1640). Existing smokes re-run PASS (`smoke`, `smoke:kitchen`, `smoke:gallery`, `smoke:instrument`, `smoke:modes`, `smoke:sessions`, `smoke:permissions`) — two probes had to follow Phase 8: `smoke:modes` counts the user's commands apart from the one capabilities ping (and now names whichever check fails instead of a bare `FAIL`), `smoke:sessions` walks into the sheet's Appearance group to read the theme choices. |
| 2026-12-29 | 8 | Keyed local backends (amendment, from "It doesn't connect to Unsloth nor does it see the model"): Studio answers every `/v1/*` request with `401 Not authenticated` without a Bearer key and the desk had no key plumbing at all. `protocol/v0`: `BackendConfig` gains `apiKey` (TS + Swift regenerated) — it rides `session.start` only, never settings. Keys live in `api-keys.json` beside `settings.json` (0600, keyed by backend kind; `WorkspaceStore.readApiKeys/apiKeyKinds/setApiKey`, `sanitizeApiKeysFile` skips a bad row instead of dropping the file, `sanitizeBackend` rejects a backend record that carries a key); `src/main/api-keys.ts` is the single seam between the engine IPC and the store. `engine:probe` takes `{ baseURL, kind }` and attaches that kind's key; `engine:start` injects it after `sanitizeStartInput` (which refuses a key sent from the renderer — only main may attach one); `engine:set-key` / `engine:key-kinds` let the renderer store, forget or ask **presence only**. The key never crosses IPC back, is never logged and never in a transcript. Sidecar `makeBackend` hands `apiKey` straight to AgentCore's `UnslothStudioBackend`/`LMStudioBackend`/`OMLXBackend`/`OpenAICompatibleBackend` (Ollama and EXO take no key in AgentCore). `probeModels` sends `Authorization: Bearer …` and reports a refusal in the server's own words. Settings → Connection gains an API key row per backend (password field, Save key / Forget key, a `data-set` state line naming only whether one is stored, plus the backend's hint). | `npm run check` → protocol current, tsc node + web clean, eslint clean, vitest 228/228 in 15 files (+6: models +2 incl. header-on-the-wire and `HTTP 401 — Not authenticated`, projects +2 covering the store round-trip, 0600 mode, sanitizers and the snapshot never carrying a key, engine-bridge +1 refusing a smuggled key, sidecar-roundtrip +1: the real sidecar sends the key as a Bearer header and never echoes it). `npm run smoke:settings` PASS with a mock that 401s like Studio (`apiKey` option in the mock): Connection opens showing `A key is stored for this backend`, Forget → Check now → `No answer · HTTP 401 — Not authenticated`, type + Save → Check now → `Answering · 1 model · 1 ms`; the key field clears and the key is nowhere in the page; the four session requests still all carry it (wire: `requests 4, probes 2, refused 1, fileMode 600, kinds [custom], restored true`). Existing smokes re-run PASS (`smoke`, `smoke:kitchen`, `smoke:gallery`, `smoke:instrument`, `smoke:modes`, `smoke:sessions`, `smoke:permissions`). |
