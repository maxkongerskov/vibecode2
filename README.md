# VibeCode2

**The desk for your own models.**

VibeCode2 is a desktop coding agent for local models. Electron + TypeScript shell, React
surface, and VibeCoder's `AgentCore` (Swift) as a pinned sidecar. No cloud models, no cloud
telemetry.

> Working name and working tagline — both are open decisions in DIRECTION §10.

## Status

**Phase 3 — transcript renderer.** `protocol/v0` (Phase 1) is defined once in
`protocol/v0/protocol.json` and generated into TypeScript and Swift; the
`vibecode2-headless` sidecar drives the pinned `AgentCore` loop over NDJSON with
deterministic fixtures under `fixtures/transcripts/`. Phase 2 shipped the Warm Instrument
tokens and primitives (`#/kitchen`). Phase 3 turns the recorded engine events into the
transcript: user rows, streaming serif prose with markdown, thinking blocks, tool cards,
code and diff blocks, build-guard / compaction / question / approval rows and turn
footers, with Quiet · Standard · Verbose and Focus as pure view policy
(`#/gallery`, `npm run smoke:gallery`). The instrument (state machine, timer, odometers)
arrives in Phase 4.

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
```

Requires Node 22+ on macOS. The sidecar additionally needs Xcode and a Swift toolchain.
`sidecar/Package.swift` pins AgentCore by Git revision; to build against a local VibeCoder
checkout instead, set `VIBECODE2_AGENTCORE_PATH=/path/to/VibeCoder` for `sidecar:build`.
Round-trip tests spawn the built binary; rebuild after changing sidecar sources.

Re-record transcript fixtures after an intended protocol change:

```bash
VIBECODE2_UPDATE_FIXTURES=1 npx vitest run tests/sidecar-roundtrip.test.ts
```
