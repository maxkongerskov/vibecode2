# Compaction benchmark

Mode: offline-fixture · fixture turns 28 · input tokens 28220 · critical facts 6
Windows: 4096, 8192, 16000, 32000 tokens

| Method | Avg fact coverage | Avg token reduction | Avg retained tokens | Window compliant | Recent marker retained |
|---|---:|---:|---:|---|---|
| full-replace-truncate | 16.7% | 83.0% | 4790 | yes | yes |
| extractive-old | 50.0% | 82.5% | 4932 | yes | yes |
| background-summary | 100.0% | 82.8% | 4868 | yes | yes |
| opencode-like-reference | 100.0% | 82.8% | 4867 | yes | yes |

## Per-window detail

| Window | Method | Facts | Reduction | Retained | Compliant | Missing facts |
|---:|---|---:|---:|---:|---|---|
| 4096 | full-replace-truncate | 1/6 | 92.8% | 2029 | yes | FILE: src/auth/session.ts; DECISION: keep tokens in memory only; no telemetry; ERROR: TS2322 at src/auth/session.ts:44; VERIFY: npm test -- auth passed 12/12; NEXT: run node scripts/check-session.mjs |
| 4096 | extractive-old | 3/6 | 92.3% | 2171 | yes | ERROR: TS2322 at src/auth/session.ts:44; VERIFY: npm test -- auth passed 12/12; NEXT: run node scripts/check-session.mjs |
| 4096 | background-summary | 6/6 | 92.5% | 2107 | yes | — |
| 4096 | opencode-like-reference | 6/6 | 92.5% | 2106 | yes | — |
| 8192 | full-replace-truncate | 1/6 | 92.8% | 2029 | yes | FILE: src/auth/session.ts; DECISION: keep tokens in memory only; no telemetry; ERROR: TS2322 at src/auth/session.ts:44; VERIFY: npm test -- auth passed 12/12; NEXT: run node scripts/check-session.mjs |
| 8192 | extractive-old | 3/6 | 92.3% | 2171 | yes | ERROR: TS2322 at src/auth/session.ts:44; VERIFY: npm test -- auth passed 12/12; NEXT: run node scripts/check-session.mjs |
| 8192 | background-summary | 6/6 | 92.5% | 2107 | yes | — |
| 8192 | opencode-like-reference | 6/6 | 92.5% | 2106 | yes | — |
| 16000 | full-replace-truncate | 1/6 | 82.1% | 5042 | yes | FILE: src/auth/session.ts; DECISION: keep tokens in memory only; no telemetry; ERROR: TS2322 at src/auth/session.ts:44; VERIFY: npm test -- auth passed 12/12; NEXT: run node scripts/check-session.mjs |
| 16000 | extractive-old | 3/6 | 81.6% | 5184 | yes | ERROR: TS2322 at src/auth/session.ts:44; VERIFY: npm test -- auth passed 12/12; NEXT: run node scripts/check-session.mjs |
| 16000 | background-summary | 6/6 | 81.9% | 5120 | yes | — |
| 16000 | opencode-like-reference | 6/6 | 81.9% | 5119 | yes | — |
| 32000 | full-replace-truncate | 1/6 | 64.3% | 10061 | yes | FILE: src/auth/session.ts; DECISION: keep tokens in memory only; no telemetry; ERROR: TS2322 at src/auth/session.ts:44; VERIFY: npm test -- auth passed 12/12; NEXT: run node scripts/check-session.mjs |
| 32000 | extractive-old | 3/6 | 63.8% | 10203 | yes | ERROR: TS2322 at src/auth/session.ts:44; VERIFY: npm test -- auth passed 12/12; NEXT: run node scripts/check-session.mjs |
| 32000 | background-summary | 6/6 | 64.1% | 10139 | yes | — |
| 32000 | opencode-like-reference | 6/6 | 64.1% | 10138 | yes | — |

Notes: `background-summary` matches the sidecar policy (~15k or one-third window retained verbatim, summary critical facts); `opencode-like-reference` is a deterministic proxy, not a vendored implementation.
