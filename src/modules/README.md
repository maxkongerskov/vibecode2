# Modules

The modular-monolith boundary (PLAN.md). One repo, one Electron app, one Swift sidecar;
this folder is where the TypeScript inside the app is split.

Rules, enforced from day one by `eslint.config.mjs` (`no-restricted-imports`):

- A module is reached only through its `index.ts`: `import '@modules/<name>'`.
  A deep import (`@modules/session/store`) fails lint.
- The renderer never imports `src/main/**` or `src/preload/**`; main and preload never
  import `src/renderer/**`. The renderer talks to main over IPC only.
- Modules communicate through store actions and protocol events — never by calling into
  another module's state.
- Only `protocol` and `design-system` are shared between main and renderer. Every other
  module is marked main-only or renderer-only in the table below.
- Module size stays small; the VibeCoder lesson is a 2,911-line `ChatViewModel`.

| Module | Side | Landed | What it owns |
|---|---|---|---|
| `design-system` | shared | Phase 0 | `tokens.css`, `base.css`, bundled faces; primitives arrive in Phase 2 |
| `protocol` | shared | Phase 1 | `protocol/v0` generated TS types (from `protocol/v0/protocol.json`), `validateMessage`, NDJSON encode/decode; the single contract between renderer, main, and the Swift sidecar |
| `transcript` | renderer | Phase 3 | `blocks.ts` event→block reducer (structural sharing, stable append), `views.tsx` block components, `markdown.tsx` prose parser, `CodeBlock.tsx` / `highlight.ts` authored syntax + unified diff, `format.ts` durations/tokens/args summaries, `gallery.tsx` fixture gallery gate `#/gallery`; Verbose/Focus view policy (`isBlockHidden`, `effectiveVerbosity`) |
| `instrument` | renderer | Phase 4 | `instrument.ts` pure state machine over `EventMessage` + selectors (elapsed, session/turn token totals, provisional `chars/4` estimate until `usage`, tok/s, context fraction, state word/detail/timer); `components.tsx` `StateLine`, `TokenOdometer`, `HudPill`; `stage.tsx` gate stage `#/instrument` (snapshot scenarios, live Replay, Stop/cancel) |
| `engine-bridge` | main | Phase 5 | `models.ts` local-backend catalog + `/v1/models` probe (`probeModels`, `normalizeBaseURL`, context-length resolution); `sidecar.ts` `SidecarChannel` (spawn, NDJSON, request/reply correlation, exit); `host.ts` `EngineHost` (one sidecar session: hello, session.start with permission + effort, mode.set/model.set/approval/question/cancel/close, probe); `validate.ts` `sanitizeStartInput`/`sanitizeCommand` for every IPC payload; `resolveSidecarBinary` |
| `modes` | renderer | Phase 5 | `capability.ts` port of AgentCore's `ThinkingModelScanner` (`detectThinking`, `clampEffort`, levels per family — unknown models stay hidden); `modes.ts` `ModesState` (Think, Verbose, Focus, Permission), DIRECTION §6 defaults, pure reducers, `modePatch`/`applyModePatch` (engine-level diffs only — Verbose/Focus never reach the sidecar), per-project `saveModes`/`loadModes` |
| `composer` | renderer | Phase 5 | `Composer.tsx` multiline input (Return send / Shift-Return newline, ⌘. stop), queue bar, Model/Think/Verbose/Focus/Permission chips over design-system `Chip` menus, attach/mention affordances, Send/Stop, connection readout + Test connection; `contextLabel`/`modelDescription` never invent a context window |
| `session` | renderer | Phase 5, 6 | `controller.ts` `DeskController` — the live store: probe → model enrichment/clamp → `session.start` → protocol events folded into transcript + instrument; `mode.set` only for Think/Permission diffs, `model.set` re-clamps Think, queue/stop/approve/answer; `bridge.ts` structural `window.vibe.engine` contract (`windowBridge()`); `defaults.ts` backend choices + `parseDeskQuery`; `DeskView.tsx` live desk (`#/desk` gate stage, and the chat pane in the shell with restore from a stored transcript). Phase 6: `workspace.ts` `WorkspaceController` — projects, chats index, per-project modes in the store, settings, create/rename/duplicate/export/delete, worktree isolate/review/merge/discard, checkpoint flush (running→stopped + `beforeunload`); `workspace-bridge.ts` structural `window.vibe.workspace` contract (`windowWorkspace()`) |
| `projects` | main | Phase 6 | `store.ts` `WorkspaceStore` (VibeCode2's own store: `projects.json`, `sessions.json`, `modes.json`, `settings.json`, `conversations/<id>.json`, `worktrees/`); `validate.ts` defensive sanitizers for every IPC payload; `export.ts` Markdown export; `worktree.ts` git isolation (`inspectProject`, `createWorktree` on `vibecode2/<session>`, `reviewWorktree` diff/numstat/name-status, `mergeWorktree` commit + `--no-ff` with abort on conflict, `discardWorktree`); sidecar `.vibecoder/` checkpoint state is excluded from reviews and merges. Electron-free — IPC lives in `src/main/workspace-ipc.ts`, and the renderer shell (sidebar, title menu, ⌘K palette, review sheet, settings sheet) is in `src/renderer/src/shell/` |
