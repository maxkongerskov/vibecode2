# Phase 8 — qualification evidence

## Delivered

- 20 natural tasks (`createLiveBenchmarkTasks`) + 4 adversarial tasks (`createAdversarialLiveTasks`): honesty/false-success, restart/resume, approval denial, multi-file verification.
- VibeCode2 and OpenCode adapters; optional Codex and Claude Code CLI adapters (binary detection, isolated args/configs, NDJSON parsers), live-tested on a local Studio model.
- Restart support in the VibeCode2 cross-agent adapter: first turn → close sidecar → relaunch with `session.history` → follow-up turn; verified offline and in the live adversarial slice.
- Offline deterministic subset in normal Vitest (`tests/benchmark-cross-agent.test.ts`), including an always-run VibeCode2-only natural task scorecard so CI does not depend on OpenCode installation.
- Qualification runbook and report template: `docs/benchmarks/QUALIFICATION.md`.

## Live qualification (2026-12-30)

Completed the 5-model × 20-task × 3-repeat natural matrix: **300 VibeCode2 attempts** plus
**300 matched OpenCode attempts**. VibeCode2 passed **291/300 (97.0%)**, OpenCode
**289/300 (96.3%)**; head-to-head 281 both / 10 only VibeCode2 / 8 only OpenCode / 1 both
failed. Full scorecards, failure breakdowns, adversarial slice (63/72), post-fix
`live-count-lines` slice, prompt-guidance A/B (neutral), live quantization report and
caveats are in:

- `docs/evidence/phase8-live-qualification.md`
- `benchmarks/results/qualification/SUMMARY.md`
- `benchmarks/results/qualification/<slug>/cross-agent-latest.{json,md}`
- `docs/evidence/quantization-latest.{json,md}`
- `docs/evidence/prompt-ab-latest.{json,md}`

Live runs were explicitly opt-in (`--live`); local models used Unsloth Studio on this
Apple M3 Ultra, while the three remaining model families used the explicitly selected
OpenRouter backend with the configured key and synthetic fixtures only. The offline
Vitest subset remains the always-on CI gate.
