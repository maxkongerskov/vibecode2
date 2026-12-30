# OpenCode reuse plan (Astra, msg 320)

Source: `Astra.md` → **OpenCode reuse and $1,000 strategy (msg 320)**,
Astra session `ses_d3c1e7117ffe2FfbiCJjLM0qAd`.

Astra's recommendation: **selectively incorporate proven methods into AgentCore**
(not embed or fork OpenCode wholesale), keep VibeCode2's local-first privacy,
permissions and independent engine ownership, and benchmark each adopted method
against its source with the same model, quantization, hardware, repository, task
and execution budget.

## Engineering loop (every capability)

1. Research the strongest existing implementation.
2. Compare architecture, algorithms and failure handling.
3. Extract reusable code, methods and regression tests (retain notices when copying).
4. Adapt to VibeCode2 / AgentCore.
5. Benchmark against the original on identical models and tasks.
6. Keep whichever implementation performs better.

## Slices

| # | Slice | Status |
|---|---|---|
| 1 | **Runtime-aware model discovery** — native Ollama (`/api/tags` + `/api/show`) and LM Studio (`/api/v1/models`, `/api/v0/models` fallback) metadata enrichment: context window, parameter count, quantization, family, tools/vision/thinking capabilities; surfaced in Settings → Models and fed into session `ModelSpec` | **Done** |
| 2 | **Detailed model capability profiles + automatic configuration** — replace compact/frontier heuristic with per-family capability profiles, reasoning levels, recommended context budgets and tool schema policy | Next |
| 3 | **Provider compatibility + unknown tool handling** — per-runtime compatibility settings and capability-based tool advertisement instead of default-on | Planned |
| 4 | **Context compaction** — background summaries with recent-conversation retention, benchmarked against AgentCore's compactor | Planned |
| 5 | **Cross-agent benchmark** — keep OpenCode as a permanent benchmark competitor under identical conditions | Planned |
| 6 | **Local-model specialization** — compatibility database, malformed tool-call recovery, quantization-aware evaluation, hardware-aware inference configuration | Planned |

## Repositories to study

- OpenCode (MIT) — provider abstraction, model compatibility, context management, tool orchestration
- OpenAI Codex — execution loop, sandboxing, approvals, recovery
- Hermes Agent — persistent memory, skills, delegation, context engineering
- Aider — repository mapping, editing strategies, model-specific edit formats
- Pi — minimal agent architecture, provider abstraction, extensibility
- Cline — tool execution, checkpoints, autonomous task management
- Continue — codebase indexing, retrieval, local model integration

## Slice 1 evidence

- `src/modules/engine-bridge/models.ts`: native discovery/enrichment with graceful
  fallback (native errors never fail the connection test; authentication headers
  ride along; redirects remain refused; bounded `/api/show` calls).
- `src/renderer/src/shell/SettingsSheet.tsx`: Models group shows quantization,
  family and reasoning/vision/no-tool badges when discovered.
- `tests/models.test.ts`: 5 new tests covering parameter labels, LM Studio v1
  enrichment, v0 fallback, Ollama `/api/tags` + `/api/show` enrichment with a
  failed `/api/show`, and no native calls for other providers.
- Verification: `npm run check` → 425/425 tests (46 files).
