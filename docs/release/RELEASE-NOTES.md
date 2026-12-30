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
  runner, Codex/Claude Code adapters, offline CI subset and runbook. Local qualification
  (cached models only): Qwen4-35B BF16 20×3 (VibeCode2 59/60 vs OpenCode 56/60),
  Muse-Glimmer-1.5-30B BF16 20×1 (20/20 both), Mistral 5 Preview UD-Q8_K_XL 20×1
  (VibeCode2 15/20 vs OpenCode 20/20), local DeepSeek V4.1 Flash 1214 UD-Q2_K_XL 20×1
  (20/20 both). Hosted 20×3 matrix: VibeCode2 237/240 (98.8%) vs OpenCode 235/240
  (97.9%); full 4-agent hosted comparator qualification on 3 models × 20×3 (720
  attempts): Claude Code 180/180, OpenCode 179/180, VibeCode2 178/180, Codex 173/180;
  hosted adversarial 70/72; prompt A/B neutral; live quantization report 600 attempts
  (`docs/evidence/phase8-live-qualification.md`, `docs/evidence/phase8-full-comparators.md`).
- **Prompt-cache stability (AgentCore `40e22f8`)**: system prompt, transient nudges,
  tool-schema pruning and deterministic request JSON key order keep the system+tools
  prefix byte-identical across iterations, so llama.cpp/Unsloth prompt caching reuses
  it instead of re-prefilling every step (large live latency reduction).
- **Settings**: global settings search (jumps to matching groups/controls),
  sandbox can be disabled for new chats, detailed model capability display and
  per-model context/compatibility overrides.
- **Input-card permissions (Unsloth Studio parity)**: Ask for approval, Approve for me,
  Run automatically and Bypass permissions (plus Plan only), a Permissions header with direct
  Sandbox Enabled/Disabled toggle, explicit Bypass permissions confirmation that turns the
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
