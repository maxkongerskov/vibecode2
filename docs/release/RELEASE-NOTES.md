# VibeCode2 0.0.1 blueprint hardening release notes

## Highlights

- **Reliability spine**: evidence-based verification ledger, unsupported-success
  claim gating, durable pending verification, revision invalidation, bounded
  verification nudges and 30-case interruption recovery matrix (AgentCore pinned
  revision `a02182d`).
- **Provider compatibility & protocols**: full compatibility schema with Settings
  overrides; native Anthropic Messages, Google Gemini and OpenAI Responses adapters
  with offline mock protocol tests; prompt-cache routing/keys.
- **Model catalog v2**: 48 curated entries with limits/reasoning/sampling/
  compatibility metadata, TS + generated Swift loaders, validation/drift checks,
  vLLM/health/version discovery, embedding filtering, fresh cache + last-good
  inventory on outages.
- **Tool recovery**: expanded malformed tool-call corpus, safe truncated JSON
  repair, compact-model core tool schemas, scripted recovery benchmark.
- **Compaction**: held background summary reuse, stale-summary invalidation after
  model switch, token-bounded retention, opt-in native Responses compaction with
  fallback, comparative offline benchmark.
- **Local specialization**: hardware-aware opt-in runtime recommendations
  (context/parallel/batch/offload), quantization aggregation report tooling,
  family-guidance A/B switch and comparison tooling.
- **Benchmark/qualification**: 20 natural + 4 adversarial tasks, restart/resume
  runner, optional Codex/Claude adapters, offline CI subset and runbook. Live
  qualification completed on 5 models × 20 tasks × 3 repeats: VibeCode2 292/300
  (97.3%) vs OpenCode 295/300 (98.3%); adversarial slice 63/72; live quantization
  report 760 attempts (incl. same-model Qwen3.5-4B Q8_0 and local Llama 3.2 3B Q4_K_M slice); prompt guidance A/B neutral; full 4-agent comparator qualification (VibeCode2 · OpenCode · Codex · Claude Code)
  on 3 hosted models × 20 tasks × 3 repeats: Claude Code 180/180, OpenCode 179/180,
  VibeCode2 178/180, Codex 173/180 (`docs/evidence/phase8-live-qualification.md`,
  `docs/evidence/phase8-full-comparators.md`).
- **Prompt-cache stability (AgentCore `40e22f8`)**: system prompt, transient nudges,
  tool-schema pruning and deterministic request JSON key order keep the system+tools
  prefix byte-identical across iterations, so llama.cpp/Unsloth prompt caching reuses
  it instead of re-prefilling every step (large live latency reduction).
- **Settings**: global settings search (jumps to matching groups/controls),
  sandbox can be disabled for new chats, detailed model capability display and
  per-model context/compatibility overrides.
- **Input-card permissions (Unsloth Studio parity)**: Ask for approval, Approve for me,
  Run automatically and Full access (plus Plan only), a Permissions header with direct
  Sandbox Enabled/Disabled toggle, explicit Full access confirmation that turns the
  sandbox off, and transparent sidecar reconnect when the sandbox changes.

## Verification

See `docs/EXECUTION-STATE.md` for the final gate evidence (checks, AgentCore tests,
benches, smokes, package verify) and `docs/evidence/phase8-live-qualification.md` for
live scorecards, failure breakdown and caveats (two local Unsloth Studio models plus three
explicitly selected OpenRouter-hosted model families on synthetic fixtures).

## Rollback

- Application: reinstall/relaunch the previous packaged artifact; local store data
  remains backward compatible because new settings fields (`modelCompatibility`) are
  optional and sanitized. Remove per-model overrides in Settings → Models if a
  compatibility override causes a provider problem.
- Sidecar/AgentCore: `sidecar/Package.swift` pins an exact AgentCore revision;
  revert the pin and `Package.resolved` together, then rebuild. AgentCore changes
  are additive (new optional request/config fields and new backend files).
