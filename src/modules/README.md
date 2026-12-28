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
