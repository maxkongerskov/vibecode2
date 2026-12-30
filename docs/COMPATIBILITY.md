# Provider compatibility and protocol adapters (Phase 4)

## Compatibility schema

`ProviderCompatibility` (protocol/v0, TS `validate.ts`, Swift `ProviderCompatibility.swift`, `OpenAICompatibility.swift`) supports:

| Field | Meaning |
|---|---|
| `maxTokensField` | `max_tokens` or `max_completion_tokens` |
| `streamUsage` | request `stream_options.include_usage` |
| `reasoningField` | assistant replay field such as `reasoning_content` / `reasoning` / `reasoning_text` |
| `requireReasoning` | send the field on every prior assistant row, even when empty |
| `requireAssistantAfterTool` | insert an assistant row between a tool result and the next user message |
| `requireFinishReason` | reject streams that end without `finish_reason` |
| `supportsPromptCacheKey` | endpoint accepts explicit prompt-cache keys/markers |
| `cacheFormat` | `anthropic` or `alibaba` marker format |
| `requireSignature` | reasoning signature requirement flag |
| `supportsEffortUpdates` | endpoint accepts mid-conversation reasoning-effort changes |
| `supportsSystemUpdates` | endpoint accepts mid-conversation system updates |
| `mediaInput` | where media inputs travel (`assets` / `state` / `root`) |

Precedence: provider/model auto profile → explicit per-model user override. Validation rejects unknown token fields, reserved reasoning fields, invalid cache formats/media inputs and non-boolean flags. Settings → Models exposes an automatic/custom compatibility editor per model, persisted locally per model id; reset restores automatic defaults.

## Native protocol adapters (AgentCore)

| Protocol | Adapter | Notes |
|---|---|---|
| OpenAI Chat Completions | `OpenAICompatibleBackend` / `OpenAICompatibleClient` | Existing local/custom first-class path; reasoning aliases, finish reason strictness, assistant-after-tool, usage. |
| OpenAI Responses | `OpenAIResponsesBackend` | Used for the explicit cloud `openai` provider; `store: false`, native `function_call`/`function_call_output`, reasoning effort, `prompt_cache_key`, streaming SSE + JSON fallback, native `/responses/compact` helper. |
| Anthropic Messages | `AnthropicBackend` | Streaming SSE, `tool_use`/`tool_result` blocks, thinking budgets, `cache_control` on the last tool definition, cache-token usage accounting. |
| Google Gemini | `GoogleGeminiBackend` | Native `generateContent` SSE, system instruction, function declarations/calls/responses, thought parts, usage metadata, JSON fallback. |

Local-first invariants are unchanged: cloud providers remain opt-in in Settings, named cloud hosts are allow-listed by `validateBackendURL`/`LocalBackendPolicy`, and gates/keys are injected only by main. Offline protocol tests use mock URLProtocol servers (`Tests/AgentCoreTests/ProviderProtocolAdaptersTests.swift`) and never call a cloud endpoint.

## Prompt caching

- `AgentLoop.Configuration.promptCacheKey` is passed to `ChatRequest.promptCacheKey`; the sidecar sets a stable per-session key (`vc2-<session>`).
- OpenAI Responses sends it as `prompt_cache_key`; Anthropic marks the last tool definition with ephemeral `cache_control` and counts cache-read/write tokens in prompt usage.
- Compaction summarizer requests use a stable `vc2-compact-<session>` key so repeated summary calls can reuse provider cache where supported.
- Gemini explicit cache resources are not created automatically; this is documented as unsupported rather than silently ignored.

## Unknown/limited tool support

- `supportsTools: false` suppresses all tool schemas (`PlannedBackend.allowTools = false`).
- Compact models (`scale == .compact` and window ≤ 16k) receive only the core coding tool set plus MCP namespaced tools; `tool_search` stays available for discovery.
- Malformed tool calls are repaired before dispatch (`ToolCallRepair`) and never bypass permission/sandbox/path checks.

## Verification

```bash
cd /Users/maxkongerskov/Vibecoder && swift test --filter ProviderProtocolAdaptersTests
npm run sidecar:build
npx vitest run tests/models.test.ts tests/sidecar-roundtrip.test.ts
```
