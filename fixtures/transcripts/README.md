# Transcript fixtures

Event-only NDJSON streams recorded from the real `vibecode2-headless` sidecar driving the
pinned AgentCore loop against the scripted OpenAI-compatible mock in
`tests/helpers/mock-model.ts`. Phase 3 (transcript renderer) and Phase 4 (instrument) replay
these forever; `tests/sidecar-roundtrip.test.ts` re-runs every scenario live and compares
the normalized stream byte-for-byte.

| Fixture | Scenario |
|---|---|
| `text-turn.jsonl` | Plain streamed text turn (`text.delta`, `usage`, `message.assistant`, `turn.finished` `stop`) |
| `tool-turn.jsonl` | Two iterations: `run_shell`-free `list_directory` tool call, then a final answer |
| `approval-turn.jsonl` | `run_shell` in build mode blocks on `approval.requested`; `approval.decision` `deny` yields an error `tool.result` |
| `question-turn.jsonl` | `ask_user` suspends on `question.asked`; `question.answer` returns the answer as the tool result |
| `cancel-turn.jsonl` | Streaming turn cancelled mid-delta → `turn.finished` `cancelled`; next turn succeeds |
| `error-turn.jsonl` | Upstream HTTP 400 → `turn.error` + `turn.finished` `error: …`; next turn succeeds |

Normalization (`normalizeTranscript` in `tests/helpers/sidecar-harness.ts`): UUIDs become
`<uuid:N>` in order of first appearance, `timestamp` becomes `<timestamp>`, durations
become `<duration>`, and the temp project path becomes `<sub:N>`. The fixture project's
`hello.txt` has a pinned mtime so `list_directory` output is stable.

Re-record after an intended protocol change:

```bash
VIBECODE2_UPDATE_FIXTURES=1 npx vitest run tests/sidecar-roundtrip.test.ts
```
