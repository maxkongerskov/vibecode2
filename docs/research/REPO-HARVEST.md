# Research harvest — method matrix

Source snapshot: 2026-12-30, GitHub default branches via `gh api` + project docs.
This is the Phase 2 decision record for the Astra blueprint. No source was vendored;
the adopted items are clean-room adaptations unless an explicit MIT/Apache attribution
is added to `THIRD_PARTY_NOTICES.md`.

## Repository / license inventory

| Repository | License | Main extraction targets | Decision |
|---|---|---|---|
| [OpenCode](https://github.com/anomalyco/opencode) | MIT | Provider packages/compatibility schema, model capability catalog (`models.dev` shape), runtime-specific discovery (Ollama/LM Studio/vLLM), background compaction with held summaries, tool orchestration, ACP/client protocol | **Adopt/adapt** — primary blueprint source; keep copyright/license notice for any copied code |
| [OpenAI Codex](https://github.com/openai/codex) | Apache-2.0 | Agent loop, sandbox/approval model, exec formats, AGENTS.md hierarchy, recovery/compaction behaviors | **Adopt patterns**, keep NOTICE for adapted code |
| [Hermes Agent](https://github.com/NousResearch/hermes-agent) | MIT (LICENSE text; GitHub API reports NOASSERTION) | Memory/preferences, past-conversation search, reusable skills, delegation, context engineering | **Adapt patterns** (skills/memory/delegation already partially present) |
| [Aider](https://github.com/Aider-AI/aider) | Apache-2.0 | Repository map, edit formats, model-specific edit strategies, benchmark fixtures | **Adapt methods** for edit reliability/benchmark tasks |
| [Pi](https://github.com/badlogic/pi-mono → earendil-works/pi) | MIT | Minimal agent harness, provider abstraction, extensions/skills/prompt templates, JSON/RPC/SDK modes | **Adopt structure ideas**; keep engine independent |
| [Cline](https://github.com/cline/cline) | Apache-2.0 | Tool execution UX, checkpoints, autonomous task management, eval harnesses | **Adapt patterns** into verification/checkpoint work |
| [Continue](https://github.com/continuedev/continue) | Apache-2.0 | Codebase indexing/retrieval, local-model integration, docs/agent config | **Reference only** (repo marked read-only/maintenance mode) |

## Method matrix

| Capability | Strongest references | What we extract/adapt | VibeCode2 workstream |
|---|---|---|---|
| Model capability profiles | OpenCode/models.dev, Pi provider abstraction | Per-model limits (context/input/output), capability schema (`tools`, `input`, `output`, `reasoning` with toggle/effort/budget/default), explicit override precedence | Phase 3 (`model-catalog`, `ModelCapabilities`) |
| Runtime discovery | OpenCode Ollama/LM Studio/vLLM discovery | Native `/api/tags` + `/api/show` (Ollama), `/api/v1/models` + `/api/v0/models` (LM Studio), vLLM `/health` + `/v1/models` (`max_model_len`), embedding exclusion, last-good cache policy | Phase 1 done for Ollama/LM Studio; Phase 3 vLLM/cache |
| Provider compatibility | OpenCode compatibility fields | Reasoning field + requireReasoning, maxTokensField, requireFinishReason, requireAssistantAfterTool, streamUsage, prompt-cache fields, effort/system update flags, provider/model/variant precedence | Phase 4 |
| Provider protocols | OpenCode provider packages, Codex/Anthropic/Google docs | OpenAI Chat (existing), OpenAI Responses, Anthropic Messages, Google Gemini/Vertex adapters; offline mock matrix | Phase 4 |
| Tool calling / recovery | OpenCode, Pi tools, Cline checkpoints | Model-aware/adaptive tool schema budgets, malformed argument recipe corpus, alias/typo repair, retry/nudge bounds, unknown-tool hints | Phase 5 (extend `ToolCallRepair`) |
| Context compaction | OpenCode background summaries, Codex compaction | Held background summary, ~15k recent retention, cache reuse, provider-native evaluation/fallback, critical-fact benchmark | Phase 6 (extend `BackgroundCompaction`) |
| Verification / reliability | Codex/Claude Code reliability bar + Astra msg 360 | `VerificationEvidence`, `CompletionStatus`, durable state, revision invalidation, auto check suggestion, interruption matrix, no unsupported success claims | Phase 1 done in AgentCore `62f165a` |
| Local-model specialization | OpenCode model DB, Hermes/Continue local integration ideas | Quantization/digest metadata, quantization-grouped eval report, hardware-aware fallback/config recommendations, family prompt validation | Phase 7 |
| Cross-agent benchmark | OpenCode SDK/CLI, Codex/Claude CLI patterns | Permanent competitor adapter with identical model/task/repo/budget, 20 tasks, 300-attempt qualification report, offline deterministic subset | Phase 8 (harness done; live qualification runbook/report) |

## Non-goals / rejected approaches

- **Embedding OpenCode as the entire engine**: rejected as primary strategy; VibeCode2 keeps AgentCore/VibeCode2 protocol ownership.
- **Forking OpenCode**: higher maintenance/identity conflict; reject in favor of selective adaptations.
- **Copying without attribution**: rejected; any substantial copied code requires license notice update.
- **Continue as active dependency**: repo is read-only/unmaintained; use only as reference.
- **Silent cloud/telemetry**: never; local-first and explicit cloud opt-in remain invariant.
