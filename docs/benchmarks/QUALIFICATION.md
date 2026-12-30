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
- Live qualification completed 2026-12-30: 5 models × 20 natural tasks × 3 repeats = **300 VibeCode2 attempts** plus **300 matched OpenCode attempts**. VibeCode2 passed **291/300 (97.0%)**, OpenCode **289/300 (96.3%)** (head-to-head: 281 both, 10 only VibeCode2, 8 only OpenCode, 1 both failed). Full scorecards, failure breakdown, adversarial slice (63/72), post-fix `live-count-lines` slice, prompt A/B (neutral), live quantization report and caveats are in `docs/evidence/phase8-live-qualification.md` and `benchmarks/results/qualification/SUMMARY.md`. Two model families ran local on Unsloth Studio (Qwen3.5-4B UD-Q4_K_XL, Qwen4-35B BF16); three families ran explicitly with `--backend openrouter` on synthetic fixtures using the configured credential (quantization `provider-managed`).
