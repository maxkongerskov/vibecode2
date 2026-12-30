# Third-party notices

VibeCode2 is MIT licensed. This file records open-source projects whose code or
interaction patterns were ported/adapted with attribution. License verification
snapshot and method decisions: `docs/research/LICENSES.md`, `docs/research/REPO-HARVEST.md`.

## Hermes Agent (Nous Research) — MIT
- Repository: https://github.com/NousResearch/hermes-agent
- Used for the computer-use integration pattern (`tools/computer_use`): MCP-backed
  cua-driver lifecycle, background-first input, accessibility tree + screenshot
  capture, and explicit permission checks.
- Used for context-reference and skill/agent discovery patterns.

## cua-driver / trycua/cua — open source
- Repository: https://github.com/trycua/cua
- Runtime dependency for computer use via `cua-driver mcp`; shipped separately by
  the user's CuaDriver installation.

## OpenCode (Anomaly) — MIT
- Repository: https://github.com/anomalyco/opencode
- Used as reference for provider compatibility fields, runtime discovery, model
  capability profiles, background compaction, custom commands, skills discovery,
  agent modes and LSP parity. No source files were vendored; adaptations are
  clean-room implementations with tests.

## OpenAI Codex — Apache-2.0
- Repository: https://github.com/openai/codex
- Used as reference for sandbox/approval, AGENTS.md, execution-model and
  verification/reliability patterns.

## Aider — Apache-2.0
- Repository: https://github.com/Aider-AI/aider
- Referenced for edit formats, repository-map and model-specific edit/benchmark
  methods; no source files vendored.

## Pi — MIT
- Repository: https://github.com/earendil-works/pi (formerly badlogic/pi-mono)
- Referenced for minimal agent harness structure/provider abstraction; no source
  files vendored.

## Cline — Apache-2.0
- Repository: https://github.com/cline/cline
- Referenced for checkpoint/tool-execution and evaluation patterns; no source files
  vendored.

## Continue — Apache-2.0
- Repository: https://github.com/continuedev/continue
- Reference only (repository is read-only/unmaintained); no source files vendored.

## Bundled npm dependencies
- Exact versions and integrity hashes are pinned in `package-lock.json`; each package
  retains its own license (the direct dependency set includes Electron, React, Vite,
  Vitest, TypeScript and ESLint under their respective MIT/Apache-2.0 terms, and
  Fontsource font packages under the OFL/MIT terms declared in their package metadata).
