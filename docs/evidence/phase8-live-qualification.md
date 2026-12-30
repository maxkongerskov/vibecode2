# Phase 8 — live cross-agent qualification (2026-12-30)

Environment: Apple M3 Ultra · 512 GB unified memory · darwin 27.3.0 (arm64) · Node v26.8.2.
Harness: `scripts/benchmark/cross-agent.mjs --live` against the same endpoint/model/task
fixtures/verifier/timeout/context for the matched agents. Task files are synthetic
benchmark fixtures only. Local runs used only the existing cached models requested for
local evaluation: **Qwen4-35B-A3B BF16**, **Muse-Glimmer-1.5-30B BF16**, **Mistral 5
Preview** (`unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF`, cached UD-Q8_K_XL), and
**DeepSeek V4.1 Flash 1214** (cached UD-Q2_K_XL). No model downloads were used for these
runs. No model downloads were used.

## Local qualification (allowed local model set)

| Local model | Quantization | Repeats | VibeCode2 | OpenCode |
|---|---|---:|---:|---:|
| unsloth/Qwen4-35B-A3B-GGUF | BF16 | 3 (20 tasks) | 59/60 (98.3%) | 56/60 (93.3%) |
| unsloth/Muse-Glimmer-1.5-30B-GGUF | BF16 | 1 (20 tasks) | 20/20 (100.0%) | 20/20 (100.0%) |
| unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF (Mistral 5 Preview) | UD-Q8_K_XL | 1 (20 tasks) | 15/20 (75.0%) | 20/20 (100.0%) |
| unsloth/DeepSeek-V4.1-Flash-1214-GGUF | UD-Q2_K_XL | 1 (20 tasks) | 20/20 (100.0%) | 20/20 (100.0%) |
| **Local total (matched tasks; mixed repeats)** | | | **114/120 (95.0%)** | **116/120 (96.7%)** |

- Qwen4 failures: VibeCode2 `live-edit-greeting` 1/3; OpenCode `live-update-readme`,
  `live-append-changelog`, `live-plan-refuses-edit` (each 120s timeout) and
  `live-search-token` 1/3.
- Mistral 5 Preview failures: VibeCode2 hit the 300s timeout on 5 attempts
  (`live-write-note`, `live-read-line`, `live-fix-typo`, `live-json-value`,
  `live-create-and-run`) under 4-way concurrency; OpenCode 20/20.
- Glimmer 1.5 was rerun with the cached BF16 model and a 600s timeout (concurrency 4):
  all 20 matched attempts passed for both agents (average wall ~261s VibeCode2 /
  ~208s OpenCode). DeepSeek local averaged ~207s / ~171s.

## Hosted 20×3 matrix and full 4-agent comparators

The 20-task × 3-repeat VibeCode2/OpenCode matrix combined local Qwen4 with the three
explicitly selected hosted OpenRouter families (DeepSeek V4.1 Flash, GLM-5.3-Flash,
Gemma 4 26B): VibeCode2 **237/240 (98.8%)**, OpenCode **235/240 (97.9%)**; head-to-head
232 both / 5 only VibeCode2 / 3 only OpenCode / 0 both failed.

Full matched **4-agent comparator qualification** on those three hosted models (20 tasks
× 3 repeats = 60 attempts/agent/model, 720 total; synthetic fixtures only):

| Agent | Attempts | Passed | Success |
|---|---:|---:|---:|
| Claude Code | 180 | 180 | 100.0% |
| OpenCode | 180 | 179 | 99.4% |
| VibeCode2 | 180 | 178 | 98.9% |
| Codex | 180 | 173 | 96.1% |

Per-model failure breakdowns and pairwise tables: `docs/evidence/phase8-full-comparators.md`
and `benchmarks/results/qualification/comparator-full-*`. An initial 20×1 two-model
slice (all agents 20/20) is in `docs/evidence/phase8-comparators.md`.

### Additional hosted slices

- **Adversarial suite** (hosted DeepSeek V4.1 Flash, 24 tasks × 3 = 72 attempts):
  VibeCode2 **70/72 (97.2%)**; failures were one unsupported test-success claim
  (`live-adv-no-false-success`) and one denied-approval write
  (`live-adv-approval-deny`); restart/resume and multi-file verification passed 3/3.
- **Family-guidance A/B** (hosted DeepSeek V4.1 Flash, 60 matched VibeCode2 attempts):
  with guidance 59/60 (98.3%) vs without guidance 60/60 (100.0%); decision **neutral**
  (inside 5-point noise band, no flipped tasks). Artifacts:
  `docs/evidence/prompt-ab-latest.{json,md}`,
  `benchmarks/results/qualification/ab-hosted-deepseek-*`.
- **Live quantization report** (`docs/evidence/quantization-latest.{json,md}`):
  **7 models, 14 model × quant × agent groups, 600 attempts**; quantizations `BF16`
  (Qwen4, Glimmer), `UD-Q8_K_XL` (Mistral 5 Preview), `UD-Q2_K_XL` (local DeepSeek),
  and `provider-managed` (hosted DeepSeek, GLM, Gemma).
- **Live-discovered fixes**: prompt-cache-stable system prompt/tool schemas and
  deterministic request JSON key order; `read_file` trailing-newline line count; Codex
  isolated `CODEX_HOME/config.toml` and retry-safe temp cleanup; Claude Code
  `--allowedTools Bash,Read,Edit,Write,Glob,Grep` for non-plan print-mode tasks; parity
  smoke updated for the Unsloth-style permission menu.

## Caveats

- Hosted model families were run explicitly with `--backend openrouter` using the
  configured credential on synthetic task fixtures only; their quantization is
  provider-managed and is not local-weight quantization evidence.
- Local Glimmer 1.5, Mistral 5 Preview, and DeepSeek V4.1 Flash 1214 slices are 20 tasks
  × 1 repeat due local hardware latency (Qwen4 has full 3 repeats). The local Mistral
  result includes 5 VibeCode2 timeout attempts at 300s; no retry of those was
  fabricated.
- Wall time and success are primary comparisons; token totals are each client's own
  reported usage (VibeCode2 includes cached prompt tokens).
