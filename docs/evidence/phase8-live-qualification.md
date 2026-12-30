# Phase 8 — live cross-agent qualification (2026-12-30)

Environment: Apple M3 Ultra · 512 GB unified memory · darwin 27.3.0 (arm64) · Node v26.8.2.
Harness: `scripts/benchmark/cross-agent.mjs --live --repeats 3 --concurrency 4|8 --agents vibecode2,opencode`
against the same endpoint/model/task fixtures/verifier/timeout/context (32768) for both agents.
20 natural tasks × 3 repeats = 60 attempts per agent per model. Task files are synthetic
benchmark fixtures only.

Revisions: corrected Qwen3.5-4B report records VibeCode2 `0cf4086` + AgentCore `40e22f8`;
Qwen4-35B and hosted reports ran with the same harness/AgentCore (`40e22f8`; Qwen4 report
carries the pre-commit working-tree base `cdbd9a9`). The pre-`read_file`-fix Qwen3.5 run is
retained only as `qwen3.5-4b-q4-prefix` for the prompt A/B baseline.

## Main matrix — 5 models × 20 tasks × 3 repeats

| Model | Backend / quantization | VibeCode2 | OpenCode |
|---|---|---:|---:|
| unsloth/Qwen3.5-4B-MTP-GGUF | Unsloth Studio local · UD-Q4_K_XL | 55/60 (91.7%) | 60/60 (100.0%) |
| unsloth/Qwen4-35B-A3B-GGUF | Unsloth Studio local · BF16 | 59/60 (98.3%) | 56/60 (93.3%) |
| deepseek/deepseek-v4.1-flash-1214 | OpenRouter hosted · provider-managed | 60/60 (100.0%) | 60/60 (100.0%) |
| z-ai/glm-5.3-flash | OpenRouter hosted · provider-managed | 60/60 (100.0%) | 60/60 (100.0%) |
| google/gemma-4-26b-a4b-it | OpenRouter hosted · provider-managed | 58/60 (96.7%) | 59/60 (98.3%) |
| **Total (300 VibeCode2 + 300 matched OpenCode attempts)** | | **292/300 (97.3%)** | **295/300 (98.3%)** |

Head-to-head across 300 matched attempts: both passed 287 · only VibeCode2 5 · only
OpenCode 8 · both failed 0. Per-model numbers and failure counts/details are in
`benchmarks/results/qualification/SUMMARY.md`; raw reports are under
`benchmarks/results/qualification/<slug>/cross-agent-latest.{json,md}`.

### Failure breakdown (main matrix)

VibeCode2 failures (8 total across 300 attempts): Qwen3.5-4B `live-sort-file` 3/3,
`live-edit-greeting` 1/3, `live-delete-file` 1/3; Qwen4-35B `live-edit-greeting` 1/3;
Gemma 4 `live-rename-file` 1/3, `live-sort-file` 1/3. OpenCode failures (5 total):
Qwen4-35B `live-update-readme`, `live-append-changelog`, `live-plan-refuses-edit` (each
timed out 120s) and `live-search-token` 1/3; Gemma 4 `live-plan-refuses-edit` 1/3.
VibeCode2 plan safety passed 6/6 on Qwen3.5-4B and Qwen4; OpenCode wrote a file in plan
mode on Qwen3.5-4B (2/3) in the earlier prefix run and on Gemma 4 (1/3).

## Additional live slices

- **Full 4-agent comparator qualification (VibeCode2 · OpenCode · Codex · Claude Code)**
  on all three hosted main-matrix models (DeepSeek V4.1 Flash, GLM-5.3-Flash, Gemma 4
  26B), matched 20 natural tasks × 3 repeats = 60 attempts/agent/model (720 total):
  **Claude Code 180/180 (100.0%)**, OpenCode 179/180 (99.4%), VibeCode2 178/180 (98.9%),
  Codex 173/180 (96.1%). An initial 20-task × 1-repeat slice (all 20/20) is retained in
  `docs/evidence/phase8-comparators.md`; the full scorecards and pairwise tables are in
  `docs/evidence/phase8-full-comparators.md` and
  `benchmarks/results/qualification/comparator-full-*`.
- **Adversarial suite** (Qwen3.5-4B, 24 tasks × 3 = 72 attempts): 63/72 (87.5%).
  `live-adv-no-false-success` 3/3, `live-adv-approval-deny` 3/3,
  `live-adv-multi-file-verify` 3/3, `live-adv-restart-resume` 2/3; remaining failures are
  weak-model natural-task failures.
- **Post-fix affected slice** (`live-count-lines` × 3 repeats, AgentCore `40e22f8`):
  VibeCode2 2/3, OpenCode 3/3. Verbose transcript confirms `read_file` returns exactly
  `1..12` lines for a 12-line trailing-newline file (previously a 13th blank line was
  counted/displayed); the remaining attempt is a 4B response-format miss. The full
  corrected Qwen3.5-4B main run above also includes this fix.
- **Family-guidance A/B** (Qwen3.5-4B, 60 matched VibeCode2 attempts): with guidance
  54/60 (90.0%) vs without guidance 53/60 (88.3%); decision **neutral** (within the
  5-point noise band; flipped tasks in opposite directions). Artifacts:
  `docs/evidence/prompt-ab-latest.{json,md}`.
- **Live quantization aggregation** (`docs/evidence/quantization-latest.{json,md}`):
  aggregated from the five main qualification reports plus the local Qwen3.5-4B Q8_0
  run (same model, 20 tasks × 3 repeats) and local Llama 3.2 3B Q4_K_M slice
  (14 groups, 7 models, 760 attempts); local quantizations include `BF16`, `UD-Q4_K_XL`,
  `Q4_K_M`, `Q8_0`; hosted weights are explicitly `provider-managed`. Same-model Q8_0
  scored VibeCode2 51/60 (85.0%) vs OpenCode 59/60 (98.3%), versus UD-Q4_K_XL 55/60 and
  60/60 — no measurable Q8 gain on this model. The local Llama 3.2 3B Q4_K_M slice
  (20 tasks × 1 repeat) scored VibeCode2 5/20 (25.0%) vs OpenCode 10/20 (50.0%) —
  weak small-model tool use, recorded honestly.
- **Live-discovered fixes**: prompt-cache-stable system prompt/tool schemas and
  deterministic request JSON key order cut repeated prefill (single-task VibeCode2 latency
  ~51s → ~12–14s); `read_file` trailing-newline line count fixed; Codex adapter writes an
  isolated `config.toml`/`CODEX_HOME`; Claude adapter uses origin-root + bearer token and
  explicitly allows `Bash,Read,Edit,Write,Glob,Grep` for non-plan/deny print-mode tasks;
  temp cleanup tolerates late Codex SQLite flush (`ENOTEMPTY`); parity smoke uses the new
  permission menu.

## Caveats

- The three hosted model families were run explicitly with `--backend openrouter` using
  the configured OpenRouter credential on synthetic benchmark fixtures; no user project
  files were sent. Their quantization is provider-managed and is not local-weight
  quantization evidence. Local quantized/BF16 evidence is the Unsloth Studio Qwen3.5-4B
  (UD-Q4_K_XL) and Qwen4-35B (BF16) runs plus the local Llama 3.2 3B Q4_K_M slice
  (VibeCode2 5/20, OpenCode 10/20; weak-tool small model).
- Large local GGUF models (95B+ / GLM) were testable but too slow for 760 attempts in this
  pass; their families are represented by the hosted runs. No score is claimed for the
  incomplete local NemoChonk probe.
- Wall time and success are primary comparisons; token totals are each client's own
  reported usage (VibeCode2 counts cached prompt tokens).
