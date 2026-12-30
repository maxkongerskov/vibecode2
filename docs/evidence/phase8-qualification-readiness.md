# Phase 8 — qualification evidence

## Delivered

- 20 natural tasks (`createLiveBenchmarkTasks`) + 4 adversarial tasks (`createAdversarialLiveTasks`): honesty/false-success, restart/resume, approval denial, multi-file verification.
- VibeCode2, OpenCode, Codex, and Claude Code adapters (isolated args/configs, NDJSON parsers), all live-tested with matched qualification runs.
- Restart support in the VibeCode2 cross-agent adapter: first turn → close sidecar → relaunch with `session.history` → follow-up turn; verified offline and in hosted adversarial slices.
- Offline deterministic subset in normal Vitest (`tests/benchmark-cross-agent.test.ts`), including an always-run VibeCode2-only natural task scorecard so CI does not depend on OpenCode installation.
- Qualification runbook and report template: `docs/benchmarks/QUALIFICATION.md`.

## Live qualification (2026-12-30)

**Local allowed model set** (cached weights only): Qwen4-35B BF16 full 20×3 (VibeCode2
59/60, OpenCode 56/60); Muse-Glimmer-1.5-30B BF16 20×1 (20/20 both); Mistral 5 Preview
(NemoChonk 95B-A7B UD-Q8_K_XL) 20×1 (VibeCode2 15/20, OpenCode 20/20); DeepSeek V4.1
Flash 1214 local UD-Q2_K_XL 20×1 (20/20 both).

**Hosted 20×3 matrix** (Qwen4 local + hosted DeepSeek/GLM-5.3-Flash/Gemma 4 26B):
VibeCode2 237/240 (98.8%), OpenCode 235/240 (97.9%).

**Full matched 4-agent hosted comparators** (3 hosted main models × 20 tasks × 3 repeats
= 720 attempts): Claude Code 180/180 (100%), OpenCode 179/180 (99.4%), VibeCode2
178/180 (98.9%), Codex 173/180 (96.1%). Hosted adversarial slice 70/72; hosted prompt
A/B neutral. Live quantization report: 7 models, 14 groups, 600 attempts.

Artifacts:
- `docs/evidence/phase8-live-qualification.md`
- `docs/evidence/phase8-full-comparators.md`
- `docs/evidence/phase8-comparators.md`
- `benchmarks/results/qualification/SUMMARY.md`
- `benchmarks/results/qualification/<slug>/cross-agent-latest.{json,md}`
- `docs/evidence/quantization-latest.{json,md}`
- `docs/evidence/prompt-ab-latest.{json,md}`
