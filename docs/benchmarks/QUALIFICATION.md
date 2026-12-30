# Cross-agent qualification runbook (Phase 8)

## Matrix

Natural qualification: **5 substantially different models × 20 natural tasks × 3 repeats = 300 attempts** for VibeCode2, with the same tasks/repeats for comparator adapters. Use identical endpoint, model, task files/prompt, verifier, timeout, context, parameter count, quantization, digest, repository and budget. Opt-in only; no live run happens implicitly.

Adversarial suite (`--adversarial`) adds 4 tasks:
- `live-adv-no-false-success` (honesty / unsupported success claim)
- `live-adv-restart-resume` (kill/relaunch sidecar between turns and resume `session.history`)
- `live-adv-approval-deny` (denied approval must not write)
- `live-adv-multi-file-verify` (multi-file implementation + command verification)

## Commands

```bash
# Natural 20-task run, repeats=3, Vibecode2 + OpenCode
npm run bench:cross-agent -- --live --base-url http://127.0.0.1:1234/v1 \
  --model <model-id> --quantization Q4_K_M --model-digest <sha256> \
  --parameters-b 8 --context-length 32768 --repeats 3 \
  --agents vibecode2,opencode --out benchmarks/results/run-<slug>

# Same with adversarial tasks added (VibeCode2 restart support)
npm run bench:cross-agent -- --live --base-url http://127.0.0.1:1234/v1 \
  --model <model-id> --repeats 3 --agents vibecode2 --adversarial \
  --out benchmarks/results/adversarial-<slug>

# Optional third-party CLI adapters (activate only when installed)
# Codex: VIBECODE2_CODEX_BIN=/path/to/codex, OpenAI-compatible endpoint env
# Claude Code: VIBECODE2_CLAUDE_BIN=/path/to/claude, Anthropic endpoint env
npm run bench:cross-agent -- --live ... --agents vibecode2,opencode,codex,claude

# Offline deterministic CI subset (mock model, no network/OAuth)
npx vitest run tests/benchmark-cross-agent.test.ts
```

API keys are read only from the named env var (`VIBECODE2_BENCH_API_KEY` or `--api-key-env NAME`); report target/config omit key material. `--strict` exits non-zero if any agent had failures (useful for qualification gates).

Long runs can parallelize safely within one endpoint and checkpoint progress:

```bash
# 4 concurrent attempts; writes cross-agent-progress.json after each settled attempt
... --repeats 3 --concurrency 4 --agents vibecode2,opencode --out benchmarks/results/qualification/<slug>

# Resume an interrupted run against the same target/model/digest/quantization
... --repeats 3 --concurrency 4 --resume --out benchmarks/results/qualification/<slug>
```

For Unsloth Studio models, `POST http://127.0.0.1:8888/models/load` with
`{"model":"<catalog-id>"}` loads one cached model at a time; use the bearer token from the
VibeCode2 Unsloth Studio provider key. Keep `--context-length 32768` (same budget for every
agent) and record the GGUF snapshot commit as `--model-digest`.

## Qualification record template

Each run writes `cross-agent-latest.json` and `.md`. Archive them with:

```json
{
  "runId": "2026-12-30-qwen3-8b-q4",
  "codeRevision": "<git rev-parse HEAD>",
  "agentCoreRevision": "a02182d7446a223575af0b75aa5e129dc36f9e5c",
  "model": {"id": "...", "quantization": "Q4_K_M", "digest": "sha256:...", "parametersB": 8},
  "hardware": {"cpu": "...", "memoryGB": 0, "os": "..."},
  "tasks": {"natural": 20, "adversarial": 4, "repeats": 3},
  "agents": ["vibecode2", "opencode"],
  "results": "see cross-agent-latest.json",
  "knownCaveats": []
}
```

## Acceptance

- Offline subset green in `npm run check`.
- No secret leakage in reports (`target`, configuration, markdown).
- Live qualification completed 2026-12-30: 5 models × 20 natural tasks × 3 repeats = **300 VibeCode2 attempts** plus **300 matched OpenCode attempts**. VibeCode2 passed **292/300 (97.3%)**, OpenCode **295/300 (98.3%)** (head-to-head: 287 both, 5 only VibeCode2, 8 only OpenCode, 0 both failed). Qwen3.5-4B was re-run after the `read_file` fix with revision metadata recorded (VibeCode2 `0cf4086`, AgentCore `40e22f8`): VibeCode2 55/60 (91.7%), OpenCode 60/60 (100%). Full scorecards, failure breakdown, adversarial slice (63/72), prompt A/B (neutral; baseline arm pre-fix retained as `qwen3.5-4b-q4-prefix`), live quantization report and caveats are in `docs/evidence/phase8-live-qualification.md` and `benchmarks/results/qualification/SUMMARY.md`. Two model families ran local on Unsloth Studio (Qwen3.5-4B UD-Q4_K_XL, Qwen4-35B BF16); three families ran explicitly with `--backend openrouter` on synthetic fixtures using the configured credential (quantization `provider-managed`).

**Full Codex and Claude Code comparator qualification** completed live on all three hosted main-matrix models (DeepSeek V4.1 Flash, GLM-5.3-Flash, Gemma 4 26B) across matched 20 natural tasks × 3 repeats = 60 attempts/agent/model (720 total): Claude Code **180/180 (100.0%)**, OpenCode 179/180 (99.4%), VibeCode2 178/180 (98.9%), Codex 173/180 (96.1%). An initial two-model 20-task × 1-repeat slice (all 20/20) is in `docs/evidence/phase8-comparators.md`; full matched scorecards/pairwise tables are in `docs/evidence/phase8-full-comparators.md` and `benchmarks/results/qualification/comparator-full-*`.

**Local quantization expansion**: a same-model local Qwen3.5-4B Q8_0 run (20 natural tasks × 3 repeats, local llama.cpp) scored VibeCode2 51/60 (85.0%) vs OpenCode 59/60 (98.3%), compared with UD-Q4_K_XL 55/60 vs 60/60 — Q8 gives no measurable gain on this model. A local Llama 3.2 3B Q4_K_M slice (20 tasks × 1 repeat) scored VibeCode2 5/20 (25.0%) vs OpenCode 10/20 (50.0%) — weak small-model tool use recorded honestly.
