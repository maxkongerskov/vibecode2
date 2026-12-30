# Model catalog, discovery and capability profiles (Phase 3)

## Source of truth and loaders

- JSON: `src/modules/engine-bridge/model-catalog.json` (schema version 2, catalog version `2026-12-30`, 48 curated entries).
- TypeScript loader: `src/modules/engine-bridge/model-catalog.ts` imports the JSON directly and exposes `lookupModelCatalog`, `resolveModelProfile`, `reasoningProfileProblem`, `MODEL_CATALOG_FIXTURES` and `MODEL_CATALOG_VERSION`.
- Swift loader: `sidecar/Sources/vibecode2-headless/ModelCatalog.generated.swift` is generated from the same JSON and used by `ModelCapabilityProfile.detect` for context, parameter count, tool/vision/thinking defaults and output reservation.
- Maintenance script: `scripts/model-catalog.mjs`.

```bash
npm run catalog:gen     # validate JSON and regenerate the Swift loader
npm run catalog:check   # validate + fail if generated Swift is stale (runs in npm run check)
```

## Precedence

`runtime native metadata > explicit user override > bundled catalog > conservative heuristics`

- **Runtime**: Ollama `/api/tags` + `/api/show`, LM Studio `/api/v1/models` + `/api/v0/models`, vLLM metadata, `/v1/models` advertised context/capability fields.
- **User override**: Settings → Models context window input and Compatibility overrides; stored locally per model id in `settings.json` (`modelContext`, `modelCompatibility`) and passed in `session.start`/`model.set` `ModelSpec`.
- **Catalog**: detailed per-model limits (`contextLength`, `maxInputTokens`, `maxOutputTokens`), capability flags, reasoning controls (`toggle`, `levels`, `defaultLevel`, `minBudgetTokens`, `maxBudgetTokens`), sampling presets, prompt strategy, quantization notes and compatibility defaults.
- **Heuristics**: family/parameter inference from the id only. Unknown ids never get an invented context window; `ModelCapabilityProfile` falls back to `HardwareBudget.recommendedWindow`.

## Entry shape

```json
{
  "id": "qwen3-8b",
  "family": "qwen",
  "contextLength": 40960,
  "maxInputTokens": 40960,
  "maxOutputTokens": 8192,
  "supportsTools": true,
  "supportsThinking": true,
  "reasoning": { "toggle": true, "levels": ["off","low","medium","high"], "defaultLevel": "medium", "minBudgetTokens": 1024, "maxBudgetTokens": 32768 },
  "sampling": { "temperature": 0.3, "topP": 0.9 },
  "promptStrategy": "compact-literal",
  "compatibility": { "maxTokensField": "max_tokens" },
  "source": "builtin-curated"
}
```

## Discovery and cache policy

- Ollama: `/api/tags` inventory, then bounded `/api/show` enrichment (context, tools/vision/thinking, params, quantization); embedding-only models are removed.
- LM Studio: `/api/v1/models` capability/context/params/quantization, falling back to `/api/v0/models`; non-chat model types are excluded.
- vLLM / local gateway: `/v1/models` (`max_model_len`, `owned_by`) plus `/health` and `/version` confirmation; `runtime: "vllm"` is attached when `/version` reports a semantic version.
- Any OpenAI-compatible server: embedding-only ids (e.g. `text-embedding-*`, `*-embedding-*`, `bge-*`) are excluded consistently in `parseModelsResponse`.
- `probeModelsCached` (used by the main engine pool) reuses a success for 30 s; on an outage it returns the last-good model inventory for up to 24 h with `{ ok: false, stale: true, cachedAt, error }`. Explicit refresh bypasses the fresh cache. Settings shows a stale-inventory notice instead of a blank model list.

## Maintenance workflow

1. Add or edit entries in `model-catalog.json`; keep values conservative and cite `source` in the entry.
2. Run `npm run catalog:gen`; validation rejects duplicate normalized ids/aliases, invalid contexts, inconsistent reasoning levels, bad sampling ranges and invalid compatibility fields.
3. Add/adjust fixture assertions in `tests/models.test.ts`; `npm run check` also runs `catalog:check` so JSON and Swift cannot drift.
4. Runtime field reports are preferred over catalog guesses. Local failure adjustments are made through the per-model overrides in Settings (or by editing the JSON in a future catalog release); nothing is uploaded and there is no telemetry.
