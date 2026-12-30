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

`scripts/benchmark/quantization-lib.mjs` produces `quantization-latest.{json,md}` with per-group pass rate, steps, tool errors, wall time, token totals and category breakdown. `docs/evidence/quantization-latest.{json,md}` is now **live evidence** aggregated from the Phase 8 qualification reports: **7 models, 14 model × quantization × agent groups, 600 attempts**. Local allowed models (cached weights only): Qwen4-35B-A3B BF16, Muse-Glimmer-1.5-30B BF16, Mistral 5 Preview/NemoChonk-Nano-95B-A7B UD-Q8_K_XL, DeepSeek V4.1 Flash 1214 UD-Q2_K_XL. Hosted OpenRouter families (DeepSeek V4.1 Flash, GLM-5.3-Flash, Gemma 4 26B) are explicitly labelled `provider-managed` and are not local quantization evidence. The deterministic offline fixture remains available only in tests / `--fixture` for schema checks.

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
