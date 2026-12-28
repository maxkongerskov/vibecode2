# VibeCode2

**The desk for your own models.**

VibeCode2 is a desktop coding agent for local models. Electron + TypeScript shell, React
surface, and VibeCoder's `AgentCore` (Swift) as a pinned sidecar. No cloud models, no cloud
telemetry.

> Working name and working tagline — both are open decisions in DIRECTION §10.

## Status

**Phase 5 — composer, modes, model picker, live desk.** `protocol/v0` (Phase 1) is
defined once in `protocol/v0/protocol.json` and generated into TypeScript and Swift; the
`vibecode2-headless` sidecar drives the pinned `AgentCore` loop over NDJSON with
deterministic fixtures under `fixtures/transcripts/`, and now opens every named local
backend (Ollama, Unsloth Studio, LM Studio, EXO, oMLX, custom `/v1`). Phase 2 shipped
the Warm Instrument tokens and primitives (`#/kitchen`). Phase 3 turns the recorded
engine events into the transcript with Quiet · Standard · Verbose and Focus as pure view
policy (`#/gallery`). Phase 4 added the instrument — an event-derived state machine, the
state line above the composer with a turn timer, the title-bar HUD pill (session token
odometer, tok/s, context meter from the latest `usage` over the model window), and the
turn footer's `tok/s`. Phase 5 adds the Composer (multiline input, Return send /
Shift-Return newline, ⌘. stop, queue bar) with its Model, Think, Verbose, Focus and
Permission chips, per-project mode memory, the model picker fed by the backend's
`/v1/models` with context length + thinking capability and a connection test, and the
preload → IPC → `EngineHost` bridge that carries them to the sidecar. `#/desk`
(`npm run smoke:modes`) is the live desk: chip changes reach the next turn (Think effort
in the request body, Permission enforced in the sidecar), while Verbose and Focus change
rendering only.

## Documents

- [DIRECTION.md](./DIRECTION.md) — purpose, visual system, the instrument, modes. *Design authority.*
- [PLAN.md](./PLAN.md) — phases, gates, progress log.
- [ASSETS.md](./ASSETS.md) — what we bring from VibeCoder and what we leave behind.

## Develop

```bash
npm install
npm run dev            # opens the window with tokens loaded
npm run sidecar:build  # compiles sidecar/.build/debug/vibecode2-headless
npm run check          # protocol drift check + typecheck + lint + tests
npm run smoke          # build, open window, capture evidence, quit
npm run smoke:kitchen  # build, open #/kitchen, capture light + dark evidence
npm run smoke:gallery  # build, open #/gallery, capture fixture replays (light/dark, modes)
npm run smoke:instrument # build, open #/instrument, capture HUD + state line, live replay/stop
npm run smoke:modes    # build, open #/desk against the real sidecar + scripted mock backend; drive the chips
```

Requires Node 22+ on macOS. The sidecar additionally needs Xcode and a Swift toolchain.
`sidecar/Package.swift` pins AgentCore by Git revision; to build against a local VibeCoder
checkout instead, set `VIBECODE2_AGENTCORE_PATH=/path/to/VibeCoder` for `sidecar:build`.
Round-trip tests spawn the built binary; rebuild after changing sidecar sources.

Re-record transcript fixtures after an intended protocol change:

```bash
VIBECODE2_UPDATE_FIXTURES=1 npx vitest run tests/sidecar-roundtrip.test.ts
```
