# VibeCode2

**The desk for your own models.**

VibeCode2 is a desktop coding agent for local models. Electron + TypeScript shell, React
surface, and VibeCoder's `AgentCore` (Swift) as a pinned sidecar. No cloud models, no cloud
telemetry.

> Working name and working tagline — both are open decisions in DIRECTION §10.

## Status

**Phase 0 — skeleton.** The window opens empty with the design tokens loaded. Nothing
user-facing ships yet.

## Documents

- [DIRECTION.md](./DIRECTION.md) — purpose, visual system, the instrument, modes. *Design authority.*
- [PLAN.md](./PLAN.md) — phases, gates, progress log.
- [ASSETS.md](./ASSETS.md) — what we bring from VibeCoder and what we leave behind.

## Develop

```bash
npm install
npm run dev      # opens the Phase-0 window with tokens loaded
npm run check    # typecheck + lint + tests
npm run smoke    # build, open window, capture evidence, quit
```

Requires Node 22+ on macOS. The engine sidecar (Phase 1+) additionally needs Xcode and a
Swift toolchain.
