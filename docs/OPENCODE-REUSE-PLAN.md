# OpenCode reuse plan (Astra, msg 320)

Full execution plan (all phases, reliability addendum, estimates): [FULL-BLUEPRINT-PLAN.md](./FULL-BLUEPRINT-PLAN.md).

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
| 2 | **Detailed model capability profiles + automatic configuration** — per-family profiles (Qwen/GLM/DeepSeek/Llama/Gemma/Mistral/Phi/MiniMax/GPT-OSS/Claude/GPT/Grok/Kimi/Command), balanced tier, metadata-driven thinking fallback/encoding, profile-driven context budgets, no-tool schema policy, family guidance, IPC metadata propagation | **Done** |
| 3 | **Provider compatibility + capability-gated tools** — configurable OpenAI wire quirks in AgentCore (`maxTokensField`, `streamUsage`, `reasoningField`, `requireReasoning`, `requireAssistantAfterTool`, `requireFinishReason`), response reasoning aliases (`reasoning`, `reasoning_text`), sidecar auto-profiles for DeepSeek/Kimi/Mistral/cloud providers, explicit `ModelSpec.compatibility` overrides, and no-tool schema suppression for models reporting `supportsTools: false` | **Done** |
| 4 | **Context compaction** — LLM-backed background summaries generated at 60% of the trigger and held until due; recent conversation retained by token budget (~15k, capped to ⅓ of smaller windows); synchronous fallback + extractive fail-open; manual `/compact` uses the same LLM summarizer + token retention; benchmark task added | **Done** |
| 5 | **Cross-agent benchmark** — `npm run bench:cross-agent` runs the same 20 natural-prompt live tasks against VibeCode2 and OpenCode (same endpoint/model/fixtures/prompt/verifier/timeout/repeats), writes per-agent + head-to-head JSON/Markdown scorecards, isolates OpenCode config with no user-global state | **Done** |
| 6 | **Local-model specialization** — local model compatibility catalog (runtime metadata wins), deterministic tool-name/argument repair, quantization-aware prompt guidance + benchmark metadata, hardware-aware fallback context budgets | **Done** |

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


## Slice 2 evidence

- `sidecar/Sources/vibecode2-headless/ModelCapabilities.swift`: deterministic family/scale
  detection with explicit native metadata first; compact/balanced/frontier budgets for
  output reserve, compaction trigger, tool-result bytes, steps and tool calls; family-specific
  guidance; native reasoning fallback; explicit no-tool policy; capability summary in prompt.
- `HarnessPrompt.swift`: added balanced-local profile and family/capability guidance injection
  without loosening shared safety, permission or CUA rules.
- `ContextPlanner.swift`: profile-driven initializer (legacy `compact:` initializer kept).
- `PlannedBackend.swift`: `allowTools` gates tool schemas when a model reports no tool calling.
- `Sidecar.swift`: uses capability profile for harness prompt, thinking detection/encoding,
  context plan and model descriptor; reports updated pinned engine revision `0dc94a7`.
- Protocol `ModelSpec` now carries `supportsThinking`, `supportsVision`, `family`; IPC
  validation also now preserves `parameterCountB` and validates the new fields.
- `src/modules/modes/capability.ts`: `detectThinkingForModel` mirrors the Swift native-thinking
  fallback so the Think chip and effort levels stay in step with the sidecar.
- Slice-1 follow-up from OpenCode docs: Ollama discovery drops embedding-only models (no
  `completion` capability).
- Tests: +3 sidecar round-trip (balanced Qwen profile/guidance, no-tools schema suppression,
  metadata-driven GLM thinking encoding), +2 thinking metadata unit tests, +1 engine-bridge
  sanitizer coverage (parameter count/capability fields) — `npm run check` → **430/430**;
  `npm run bench` → **33/33** scripted tasks (100% success/recovery/verification);
  `npm run smoke:settings` → PASS.


## Slice 3 evidence

- AgentCore `599063a` (pinned): `OpenAICompatibility.swift` contract + `OpenAICompatibleClient` /
  `OpenAICompatibleBackend` / `ChatCompletionsWireAssembly` support; response decoder now
  recognizes `reasoning`, `reasoning_content`, `reasoning_text`, and `thinking`; request encoder
  can switch max-token field, omit `stream_options`, replay prior reasoning under a configured
  field, insert an assistant row between tool and user, and reject streams missing
  `finish_reason` when requested. AgentCore compatibility tests **6/6** (plus existing client /
  backend tests 25/25 green).
- Protocol `ModelSpec.compatibility` (`ProviderCompatibility` record) with IPC validation;
  sidecar `ProviderCompatibility.swift` auto-resolves:
  - DeepSeek/Kimi → `max_tokens`, `reasoning_content` replay + `requireReasoning`
  - Mistral family → `requireAssistantAfterTool`
  - cloud kinds → `requireFinishReason`; OpenAI/Groq/Fireworks/Google/OpenRouter/xAI →
    `max_completion_tokens`
  - local/custom defaults preserved (`max_tokens`, tolerant finish reason)
  - explicit model overrides win field-by-field.
- VibeCode2 sidecar tests **+3** (explicit overrides, auto DeepSeek reasoning replay, auto
  Mistral tool/user assistant insertion); engine-bridge sanitizer coverage expanded.
- `npm run check` → **433/433 tests** in 46 files.


## Slice 4 evidence

- AgentCore `b26a0a8` (pinned): `FullReplaceCompactor` accepts `keepRecentTokens`; `safeCutIndex`
  keeps recent turns within a token budget (never cutting at a tool result), falls back to
  message-count retention for short histories, and preserves the short-history compaction
  no-op. Token-retention tests **4/4** + existing compaction tests 56/56 green.
- Sidecar `BackgroundCompaction.swift`:
  - `LLMHistorySummarizer` uses the session backend/model with no tools and the
    `[vibecode2-compaction-summary]` marker; bounded transcript + prompt tokens; cancellation
    cancels the backend stream; empty/error responses fail open to AgentCore's extractive
    summary.
  - `CompactionPolicy`: retention = min(15,000, window/3) (min 512); background prepare at
    60% of the per-profile trigger; held summary reusable while its prefix is intact and
    post-summary growth stays within 45% of the trigger.
  - `Sidecar`: schedules a background summary after turns/session start at the prepare
    threshold; at a turn start waits for an in-flight summary when due, swaps it in with a
    persisted compaction boundary + `context.compacted` event, or synthesizes synchronously
    when a large user turn jumps straight past the trigger; `/compact` uses the LLM summarizer
    with token retention; model/session changes and close cancel/invalidate held state.
- Mock backend auto-answers marked summary requests (`summaryRequests` recorded separately)
  so scripted turns and benchmarks remain deterministic.
- Tests: +2 sidecar round-trip (manual LLM summary + token retention; background summary
  prepared and swapped in before a turn); benchmark task `compact-background-retention`;
  `npm run check` → **435/435**; `npm run bench` → **34/34**.


## Slice 5 evidence

- `scripts/benchmark/live-tasks.mjs`: expanded to **20 natural-prompt tasks** (read/fix/verify,
  multi-file, context, safety), with agent-neutral verifier helpers (`assistantText` /
  `toolResults`) so OpenCode and VibeCode2 are graded against the same files.
- `scripts/benchmark/cross-agent-lib.mjs` + `cross-agent.mjs` + `npm run bench:cross-agent`:
  - Agents: `vibecode2` (real sidecar protocol) and `opencode` (real CLI, `--format json`,
    isolated `HOME`/XDG temp config, provider `vibecode2bench` pointing at the exact same
    base URL/model).
  - Same fixtures/prompt/verifier/timeout/repeat count for both; temporary OpenCode config
    removed before verification so workspaces match.
  - Outputs `cross-agent-latest.json` / `.md` with per-agent metrics (passed, success rate,
    avg wall/steps/tool calls/tool errors/tokens) and head-to-head both-passed / only-first /
    only-second / both-failed.
  - API keys come from a named env var, never appear in reports/logs.
- Tests: `tests/benchmark-cross-agent.test.ts` (4 helper tests + real VibeCode2 + OpenCode
  integration against a scripted mock endpoint — both agents execute the same task).
- `npm run check` → 440/440 tests (see PLAN log); offline `npm run bench` unchanged at 34/34.


## Slice 6 evidence

- **Compatibility catalog** (`src/modules/engine-bridge/model-catalog.ts`): conservative known-family
  entries (Qwen/GLM/DeepSeek/Llama/Gemma/Mistral/Phi/MiniMax/GPT-OSS/Kimi/Command) fill missing
  context/parameter/family/reasoning/vision metadata during `/v1/models` and native Ollama / LM
  Studio discovery; runtime fields always win and unknown ids stay undefined. Exported through
  `@modules/engine-bridge`; tests **+2** (catalog fill + runtime override; native exact probes
  updated).
- **Malformed tool-call repair** (AgentCore `3415e64`, pinned): `ToolCallRepair` canonicalizes
  common aliases (`read`, `bash`, `ls`, `write`, …), case/hyphen/namespace variants and
  Levenshtein-2 typos; repairs trailing commas, code fences, double-encoded JSON, unquoted keys,
  single-quoted objects and prose-wrapped objects; invalid input is unchanged. `AgentLoop`
  applies repair before storing/dispatching calls and emits a quiet `info` note; `ToolRegistry`
  adds “Did you mean” hints for unknown tools. AgentCore `ToolCallRepairTests` **2/2** (+ targeted
  AgentLoop/Backend suite 176/176); sidecar round-trip test covers alias + malformed JSON end to
  end.
- **Quantization-aware** (`ModelSpec.quantization` through protocol/IPC): sidecar
  `ModelCapabilities` includes quantization in the capability line and adds conservative
  short-argument/verify guidance for low-bit Q2/Q3/IQ2/IQ3/2-3-bit models; live and cross-agent
  benchmark configs accept `--quantization` / `VIBECODE2_BENCH_QUANTIZATION` and record it in
  configuration/report metadata. Tests cover validation, low-bit guidance and benchmark parsing.
- **Hardware-aware** (`HardwareBudget.swift`): unknown-window fallback budgets scale with unified
  memory (e.g. 16 GB compact 8k / frontier 32k; 512 GB frontier 128k), while advertised context
  windows always win. Standalone Swift-compile test covers the table.
- `npm run check` → **445/445 tests** in 48 files; `npm run bench` → **34/34** scripted tasks.

## Composer / Thread layout follow-up

Commit `9396e4e`: dock max-width now equals chat column + gutters (`802px + 48px`) so the input
card spans the exact chat window column; dock overlays the transcript with a surface mask and
measured bottom padding (`ResizeObserver`) so scrolled text disappears behind the card; the
composer is a compact one-line card (`rows=1`, 22px line height) that only expands once the
draft exceeds one line (`data-multiline` switches radius 22px→18px).
