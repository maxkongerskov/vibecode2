# Phase 8 — qualification readiness and offline evidence

## Delivered

- 20 natural tasks (`createLiveBenchmarkTasks`) + 4 adversarial tasks (`createAdversarialLiveTasks`): honesty/false-success, restart/resume, approval denial, multi-file verification.
- VibeCode2 and OpenCode adapters; optional Codex and Claude Code CLI adapters (binary detection, isolated args, NDJSON parsers).
- Restart support in the VibeCode2 cross-agent adapter: first turn → close sidecar → relaunch with `session.history` → follow-up turn; verified offline by `tests/benchmark-cross-agent.test.ts` (`live-adv-restart-resume` passes through the real sidecar and mock model).
- Offline deterministic subset in normal Vitest (`tests/benchmark-cross-agent.test.ts`), including an always-run VibeCode2-only natural task scorecard so CI does not depend on OpenCode installation.
- Qualification runbook and report template: `docs/benchmarks/QUALIFICATION.md`.

## Live status (honest)

No local model endpoint was reachable during this execution pass (Ollama/LM Studio connection refused, Unsloth Studio timed out), so the 300-attempt live matrix was not run and no live score is claimed. The harness records hardware, model, quantization, digest, configuration and per-attempt results; running the runbook on available hardware produces the qualification artifacts.
