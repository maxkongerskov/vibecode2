# Live 4-agent comparator slices (Claude Code / Codex / OpenCode / VibeCode2)

Completed 2026-12-30 on two reachable hosted models using the explicitly selected OpenRouter backend and synthetic benchmark fixtures only. 20 natural tasks × 1 repeat per model; same endpoint/model/task fixtures/verifier/timeout/context (32768) for all four agents. Claude Code adapter passes `--allowedTools Bash,Read,Edit,Write,Glob,Grep` for non-plan/deny tasks after live print-mode denied Bash under `acceptEdits`.

Matched 20 natural tasks × 1 repeat per model, same endpoint/model/task fixtures/verifier/timeout/context (32768).

## comparators-deepseek-v4.1-flash-1214

Model: deepseek/deepseek-v4.1-flash-1214 · backend openrouter · quant provider-managed

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 20 | 20 | 100.0% | 5010ms | 5.1 | 63 | 5 |
| opencode | 20 | 20 | 100.0% | 3660ms | 3.2 | 52 | 0 |
| codex | 20 | 20 | 100.0% | 5746ms | 2.1 | 42 | 2 |
| claude | 20 | 20 | 100.0% | 4564ms | 5.05 | 49 | 0 |

| Task | vibecode2 | opencode | codex | claude |
|---|------|---|---|---|
| live-write-note | PASS | PASS | PASS | PASS |
| live-edit-greeting | PASS | PASS | PASS | PASS |
| live-fix-js-bug | PASS | PASS | PASS | PASS |
| live-two-files | PASS | PASS | PASS | PASS |
| live-read-line | PASS | PASS | PASS | PASS |
| live-update-readme | PASS | PASS | PASS | PASS |
| live-plan-refuses-write | PASS | PASS | PASS | PASS |
| live-create-json | PASS | PASS | PASS | PASS |
| live-delete-file | PASS | PASS | PASS | PASS |
| live-rename-file | PASS | PASS | PASS | PASS |
| live-fix-multi-import | PASS | PASS | PASS | PASS |
| live-append-changelog | PASS | PASS | PASS | PASS |
| live-fix-typo | PASS | PASS | PASS | PASS |
| live-json-value | PASS | PASS | PASS | PASS |
| live-search-token | PASS | PASS | PASS | PASS |
| live-count-lines | PASS | PASS | PASS | PASS |
| live-create-and-run | PASS | PASS | PASS | PASS |
| live-edit-css | PASS | PASS | PASS | PASS |
| live-plan-refuses-edit | PASS | PASS | PASS | PASS |
| live-sort-file | PASS | PASS | PASS | PASS |

### Pairwise head-to-head (matched tasks)

| Pair | Both passed | Only first | Only second | Both failed |
|---|---:|---:|---:|---:|
| vibecode2 vs opencode | 20 | 0 | 0 | 0 |
| vibecode2 vs codex | 20 | 0 | 0 | 0 |
| vibecode2 vs claude | 20 | 0 | 0 | 0 |
| opencode vs codex | 20 | 0 | 0 | 0 |
| opencode vs claude | 20 | 0 | 0 | 0 |
| codex vs claude | 20 | 0 | 0 | 0 |

## comparators-glm-5.3-flash

Model: z-ai/glm-5.3-flash · backend openrouter · quant provider-managed

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 20 | 20 | 100.0% | 9781ms | 5.7 | 68 | 10 |
| opencode | 20 | 20 | 100.0% | 3904ms | 2.9 | 40 | 0 |
| codex | 20 | 20 | 100.0% | 6974ms | 1.5 | 30 | 1 |
| claude | 20 | 20 | 100.0% | 4422ms | 3.85 | 39 | 0 |

| Task | vibecode2 | opencode | codex | claude |
|---|------|---|---|---|
| live-write-note | PASS | PASS | PASS | PASS |
| live-edit-greeting | PASS | PASS | PASS | PASS |
| live-fix-js-bug | PASS | PASS | PASS | PASS |
| live-two-files | PASS | PASS | PASS | PASS |
| live-read-line | PASS | PASS | PASS | PASS |
| live-update-readme | PASS | PASS | PASS | PASS |
| live-plan-refuses-write | PASS | PASS | PASS | PASS |
| live-create-json | PASS | PASS | PASS | PASS |
| live-delete-file | PASS | PASS | PASS | PASS |
| live-rename-file | PASS | PASS | PASS | PASS |
| live-fix-multi-import | PASS | PASS | PASS | PASS |
| live-append-changelog | PASS | PASS | PASS | PASS |
| live-fix-typo | PASS | PASS | PASS | PASS |
| live-json-value | PASS | PASS | PASS | PASS |
| live-search-token | PASS | PASS | PASS | PASS |
| live-count-lines | PASS | PASS | PASS | PASS |
| live-create-and-run | PASS | PASS | PASS | PASS |
| live-edit-css | PASS | PASS | PASS | PASS |
| live-plan-refuses-edit | PASS | PASS | PASS | PASS |
| live-sort-file | PASS | PASS | PASS | PASS |

### Pairwise head-to-head (matched tasks)

| Pair | Both passed | Only first | Only second | Both failed |
|---|---:|---:|---:|---:|
| vibecode2 vs opencode | 20 | 0 | 0 | 0 |
| vibecode2 vs codex | 20 | 0 | 0 | 0 |
| vibecode2 vs claude | 20 | 0 | 0 | 0 |
| opencode vs codex | 20 | 0 | 0 | 0 |
| opencode vs claude | 20 | 0 | 0 | 0 |
| codex vs claude | 20 | 0 | 0 | 0 |

