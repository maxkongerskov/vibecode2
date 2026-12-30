# Quantization-aware evaluation and hardware-aware configuration (Phase 7)

## Hardware recommendations (`HardwareBudget.swift`)

`HardwareBudget.recommendations(parameterCountB:quantization:compact:frontier:)` returns a user-opt-in `RuntimeRecommendation` with:

- conservative context window based on unified memory and model size,
- weight-memory estimate from parameters × quantization bytes/parameter,
- `parallel`, `batchSize`, `gpuLayers` (`all`/`partial`), safe memory budget, note,
- Ollama-style options (`num_ctx`, `num_parallel`, `num_batch`) as a recommendation map.

The engine never mutates server configuration silently. A user can copy/apply these options to their runtime; lower-memory or oversized models recommend `partial` offload and a smaller context. Tests cover 16 GB vs 128 GB Macs and Q4 vs F16 (`tests/hardware-budget.test.ts`).

## Quantization-aware evaluation

Live benchmark config already records `modelDigest`, `quantization`, `parameterCountB` and context (`scripts/benchmark/live-config.mjs`); cross-agent reports include them under `configuration`. Aggregate them by model × quantization × digest × agent:

```bash
node scripts/benchmark/quantization.mjs --input=<report.json> --input=<report2.json> --out benchmarks/results
npm run bench:quantization -- --fixture --out docs/evidence   # offline schema fixture only
```

`scripts/benchmark/quantization-lib.mjs` produces `quantization-latest.{json,md}` with per-group pass rate, steps, tool errors, wall time, token totals and category breakdown. `docs/evidence/quantization-latest.{json,md}` is now **live evidence** aggregated from the five Phase 8 qualification reports (7 models, 14 model × quantization × agent groups, 760 attempts: 300 VibeCode2 + 300 OpenCode main matrix, a same-model local Qwen3.5-4B Q8_0 run (20 tasks × 3 repeats: VibeCode2 51/60, OpenCode 59/60 vs UD-Q4_K_XL 55/60 and 60/60 — Q8 gives no measurable gain on this small model), and a local 20-task × 1-repeat Llama 3.2 3B Q4_K_M slice (VibeCode2 5/20, OpenCode 10/20 — weak small-model tool use); quantizations `BF16`, `UD-Q4_K_XL`, `Q4_K_M`, `Q8_0`, and `provider-managed` hosted weights). Hosted provider weights are explicitly labelled `provider-managed` and are not local quantization evidence. The deterministic offline fixture remains available only in tests / `--fixture` for schema checks.

## Live quantization matrix (opt-in)

For each model/quantization available locally (e.g. Qwen3-8B Q4_K_M, Q5_K_M, Q8_0, MLX-4bit; or a family with GGUF + MLX variants):

```bash
npm run bench -- --live --base-url http://127.0.0.1:1234/v1 --model <id> \
  --quantization Q4_K_M --model-digest <sha256> --parameters-b 8 --repeats 3
node scripts/benchmark/quantization.mjs --input benchmarks/results/live-latest.json --out benchmarks/results
```

Use the same 20 natural tasks and verifier for every quantization; do not compare different task sets. Record hardware (report environment), quantization label, digest, context and params. Nothing is uploaded; no telemetry.

## Catalog learned adjustments

Per-model context and compatibility overrides (Settings → Models or local settings JSON) are the local-only learned-failure adjustment mechanism; catalog updates go through `npm run catalog:gen`/`catalog:check`. See `docs/MODEL-CATALOG.md`.
