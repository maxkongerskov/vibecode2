# Phase 8 — qualification evidence

## Delivered

- 20 natural tasks (`createLiveBenchmarkTasks`) + 4 adversarial tasks (`createAdversarialLiveTasks`): honesty/false-success, restart/resume, approval denial, multi-file verification.
- VibeCode2 and OpenCode adapters; optional Codex and Claude Code CLI adapters (binary detection, isolated args/configs, NDJSON parsers), live-tested on a local Studio model.
- Restart support in the VibeCode2 cross-agent adapter: first turn → close sidecar → relaunch with `session.history` → follow-up turn; verified offline and in the live adversarial slice.
- Offline deterministic subset in normal Vitest (`tests/benchmark-cross-agent.test.ts`), including an always-run VibeCode2-only natural task scorecard so CI does not depend on OpenCode installation.
- Qualification runbook and report template: `docs/benchmarks/QUALIFICATION.md`.

## Live qualification (2026-12-30)

Completed the 5-model × 20-task × 3-repeat natural matrix: **300 VibeCode2 attempts** plus
**300 matched OpenCode attempts**. VibeCode2 passed **292/300 (97.3%)**, OpenCode
**295/300 (98.3%)**; head-to-head 287 both / 5 only VibeCode2 / 8 only OpenCode / 0 both
failed. Full scorecards, failure breakdowns, adversarial slice (63/72), corrected Qwen3.5-4B re-run with revision metadata,
prompt-guidance A/B (neutral), full 4-agent Codex/Claude comparator qualification on all three hosted main models
(720 matched attempts; Claude Code 180/180, OpenCode 179/180, VibeCode2 178/180, Codex 173/180), live quantization report and caveats are in:

- `docs/evidence/phase8-live-qualification.md`
- `benchmarks/results/qualification/SUMMARY.md`
- `benchmarks/results/qualification/<slug>/cross-agent-latest.{json,md}`
- `docs/evidence/quantization-latest.{json,md}`
- `docs/evidence/prompt-ab-latest.{json,md}`
- `docs/evidence/phase8-comparators.md`
- `docs/evidence/phase8-full-comparators.md`

Local quantization evidence also includes a same-model Qwen3.5-4B Q8_0 run (VibeCode2
51/60, OpenCode 59/60 vs UD-Q4_K_XL 55/60 and 60/60) and a Llama 3.2 3B Q4_K_M slice
(VibeCode2 5/20, OpenCode 10/20) in the live quantization report (7 models, 14 groups,
760 attempts).

Live runs were explicitly opt-in (`--live`); local models used Unsloth Studio on this
Apple M3 Ultra, while the three remaining model families used the explicitly selected
OpenRouter backend with the configured key and synthetic fixtures only. The offline
Vitest subset remains the always-on CI gate.
