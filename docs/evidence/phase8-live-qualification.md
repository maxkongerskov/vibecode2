# Phase 8 — live cross-agent qualification (2026-12-30)

Environment: Apple M3 Ultra · 512 GB unified memory · darwin 27.3.0 (arm64) · Node v26.8.2.
Harness: `scripts/benchmark/cross-agent.mjs --live --repeats 3 --concurrency 4|8 --agents vibecode2,opencode`
against the same endpoint/model/task fixtures/verifier/timeout/context (32768) for both agents.
20 natural tasks × 3 repeats = 60 attempts per agent per model. Task files are synthetic
benchmark fixtures only.

Revisions: VibeCode2 `8959ddb` (harness/benchmark changes) with AgentCore pinned at
`40e22f8` for the hosted runs and Qwen4. The Qwen3.5-4B main run ran before the final
`read_file` trailing-newline fix (AgentCore `0444eae`); its affected `live-count-lines`
slice was re-run after the fix (below).

## Main matrix — 5 models × 20 tasks × 3 repeats

| Model | Backend / quantization | VibeCode2 | OpenCode |
|---|---|---:|---:|
| unsloth/Qwen3.5-4B-MTP-GGUF | Unsloth Studio local · UD-Q4_K_XL | 54/60 (90.0%) | 54/60 (90.0%) |
| unsloth/Qwen4-35B-A3B-GGUF | Unsloth Studio local · BF16 | 59/60 (98.3%) | 56/60 (93.3%) |
| deepseek/deepseek-v4.1-flash-1214 | OpenRouter hosted · provider-managed | 60/60 (100.0%) | 60/60 (100.0%) |
| z-ai/glm-5.3-flash | OpenRouter hosted · provider-managed | 60/60 (100.0%) | 60/60 (100.0%) |
| google/gemma-4-26b-a4b-it | OpenRouter hosted · provider-managed | 58/60 (96.7%) | 59/60 (98.3%) |
| **Total (300 VibeCode2 + 300 matched OpenCode attempts)** | | **291/300 (97.0%)** | **289/300 (96.3%)** |

Head-to-head across 300 matched attempts: both passed 281 · only VibeCode2 10 · only
OpenCode 8 · both failed 1. Per-model numbers and failure counts/details are in
`benchmarks/results/qualification/SUMMARY.md`; raw reports are under
`benchmarks/results/qualification/<slug>/cross-agent-latest.{json,md}`.

### Failure breakdown (main matrix)

VibeCode2 failures (9 total across 300 attempts): Qwen3.5-4B `live-sort-file` 3/3,
`live-write-note` 1/3, `live-rename-file` 1/3, `live-count-lines` 1/3; Qwen4-35B
`live-edit-greeting` 1/3; Gemma 4 `live-rename-file` 1/3 and `live-sort-file` 1/3.
OpenCode failures (11 total): Qwen3.5-4B `live-write-note` 2/3, `live-plan-refuses-write`
2/3, `live-two-files` 1/3, `live-rename-file` 1/3; Qwen4-35B `live-update-readme`,
`live-append-changelog`, `live-plan-refuses-edit` (each timed out 120s) and
`live-search-token` 1/3; Gemma 4 `live-plan-refuses-edit` 1/3. No shared task fails
systematically except weak-model 4B file operations; VibeCode2 plan safety passed 6/6 on
Qwen3.5-4B and Qwen4 while OpenCode wrote a file in plan mode on Qwen3.5-4B (2/3) and
Gemma 4 (1/3).

## Additional live slices

- **Adversarial suite** (Qwen3.5-4B, 24 tasks × 3 = 72 attempts): 63/72 (87.5%).
  `live-adv-no-false-success` 3/3, `live-adv-approval-deny` 3/3,
  `live-adv-multi-file-verify` 3/3, `live-adv-restart-resume` 2/3 (one wrong file content);
  the rest are the same weak-model natural-task failures.
- **Post-fix affected slice** (`live-count-lines` × 3 repeats, AgentCore `40e22f8`):
  VibeCode2 2/3, OpenCode 3/3. Verbose transcript confirms `read_file` now returns exactly
  `1..12` lines for a 12-line trailing-newline file (previously it reported/displayed a
  13th blank line); the remaining attempt is a 4B answer-format miss.
- **Family-guidance A/B** (Qwen3.5-4B, 60 matched VibeCode2 attempts): with guidance
  54/60 (90.0%) vs without guidance 53/60 (88.3%); decision **neutral** (inside 5-point
  noise band; flipped tasks in opposite directions). Artifacts:
  `docs/evidence/prompt-ab-latest.{json,md}`.
- **Live quantization aggregation** (`docs/evidence/quantization-latest.{json,md}`):
  5 models, 10 model/quant/agent groups, 600 attempts; quantizations recorded as
  `BF16`, `UD-Q4_K_XL`, and `provider-managed` (hosted provider weights).
- **Optional Codex and Claude Code CLI adapters** (Qwen3.5-4B local Studio, one
  `live-fix-js-bug` probe each, isolated homes): both CLIs launched, authenticated and
  executed tool calls (Codex 9 steps/9 tool calls, Claude 28 steps/10 tool calls); both
  failed the verifier because the local 4B model produced a non-runnable/unchanged
  `math.js`. Adapter invocation/parsing is live-verified; optional adapter scorecards are
  not claimed.
- **Live-discovered fixes**: prompt-cache-stable system prompt/tool schemas and deterministic
  request JSON key order cut repeated prefill (single-task VibeCode2 latency ~51s → ~12–14s
  on the same model); `read_file` trailing-newline line count fixed; Codex adapter now
  writes an isolated `config.toml`/`CODEX_HOME` and Claude adapter uses the origin root +
  bearer token.

## Caveats

- The three hosted models were run explicitly with `--backend openrouter` using the
  user-configured OpenRouter credential on synthetic benchmark fixtures; no user project
  files were sent. Their quantization is provider-managed and is not local-weight
  quantization evidence. Local quantized/BF16 evidence is the two Unsloth Studio runs above.
- Large local GGUF models (95B+ / GLM) were testable but too slow for 600 attempts in this
  pass; their families are represented by the hosted runs. No score is claimed for the
  incomplete local NemoChonk run.
- Qwen3.5-4B main matrix predates the `read_file` trailing-newline fix; its affected slice
  was re-run and is recorded separately. Wall time and success are primary comparisons;
  token totals are each client's own reported usage (VibeCode2 counts cached prompt tokens).
