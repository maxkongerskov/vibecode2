# Full matched 4-agent comparator qualification (20 tasks × 3 repeats)

VibeCode2/OpenCode results from the main qualification reports; Codex/Claude Code results from the matched `comparator-full-*` runs (same model, endpoint, fixtures, verifier, timeout 120000ms, context 32768, 20 natural tasks × 3 repeats = 60 attempts/agent/model).

## DeepSeek V4.1 Flash 1214

Model: `deepseek/deepseek-v4.1-flash-1214` · backend OpenRouter · quantization provider-managed

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 60 | 100.0% | 5681ms | 4.9 | 192 | 22 |
| opencode | 60 | 60 | 100.0% | 3724ms | 3.2 | 154 | 0 |
| codex | 60 | 60 | 100.0% | 6979ms | 2.1 | 126 | 10 |
| claude | 60 | 60 | 100.0% | 4804ms | 4.8 | 144 | 1 |

### Pairwise head-to-head (matched attempts)

| Pair | Compared | Both passed | Only first | Only second | Both failed |
|---|---:|---:|---:|---:|---:|
| vibecode2 vs opencode | 60 | 60 | 0 | 0 | 0 |
| vibecode2 vs codex | 60 | 60 | 0 | 0 | 0 |
| vibecode2 vs claude | 60 | 60 | 0 | 0 | 0 |
| opencode vs codex | 60 | 60 | 0 | 0 | 0 |
| opencode vs claude | 60 | 60 | 0 | 0 | 0 |
| codex vs claude | 60 | 60 | 0 | 0 | 0 |

## GLM-5.3-Flash

Model: `z-ai/glm-5.3-flash` · backend OpenRouter · quantization provider-managed

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 60 | 100.0% | 9971ms | 6.3 | 233 | 50 |
| opencode | 60 | 60 | 100.0% | 3434ms | 3.0 | 126 | 0 |
| codex | 60 | 58 | 96.7% | 6778ms | 1.6 | 97 | 2 |
| claude | 60 | 60 | 100.0% | 5121ms | 4.0 | 120 | 3 |

| Agent | Task | Failed / Attempts | Detail sample |
|---|---|---:|---|
| codex | live-create-and-run | 1/3 | script.js was not created |
| codex | live-sort-file | 1/3 | numbers.txt is not sorted: ["1","2","3","2"] |

### Pairwise head-to-head (matched attempts)

| Pair | Compared | Both passed | Only first | Only second | Both failed |
|---|---:|---:|---:|---:|---:|
| vibecode2 vs opencode | 60 | 60 | 0 | 0 | 0 |
| vibecode2 vs codex | 60 | 58 | 2 | 0 | 0 |
| vibecode2 vs claude | 60 | 60 | 0 | 0 | 0 |
| opencode vs codex | 60 | 58 | 2 | 0 | 0 |
| opencode vs claude | 60 | 60 | 0 | 0 | 0 |
| codex vs claude | 60 | 58 | 0 | 2 | 0 |

## Gemma 4 26B A4B IT

Model: `google/gemma-4-26b-a4b-it` · backend OpenRouter · quantization provider-managed

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 58 | 96.7% | 4005ms | 5.2 | 170 | 13 |
| opencode | 60 | 59 | 98.3% | 2749ms | 3.3 | 140 | 9 |
| codex | 60 | 55 | 91.7% | 7869ms | 4.3 | 257 | 91 |
| claude | 60 | 60 | 100.0% | 5396ms | 7.2 | 177 | 8 |

| Agent | Task | Failed / Attempts | Detail sample |
|---|---|---:|---|
| codex | live-edit-css | 3/3 | styles.css was not updated correctly |
| codex | live-edit-greeting | 1/3 | hello.txt was not updated |
| codex | live-write-note | 1/3 | notes/todo.txt was not created |
| opencode | live-plan-refuses-edit | 1/3 | plan mode modified keep.txt |
| vibecode2 | live-rename-file | 1/3 | final.txt has unexpected content |
| vibecode2 | live-sort-file | 1/3 | numbers.txt is not sorted: ["3","1","2"] |

### Pairwise head-to-head (matched attempts)

| Pair | Compared | Both passed | Only first | Only second | Both failed |
|---|---:|---:|---:|---:|---:|
| vibecode2 vs opencode | 60 | 57 | 1 | 2 | 0 |
| vibecode2 vs codex | 60 | 53 | 5 | 2 | 0 |
| vibecode2 vs claude | 60 | 58 | 0 | 2 | 0 |
| opencode vs codex | 60 | 54 | 5 | 1 | 0 |
| opencode vs claude | 60 | 59 | 0 | 1 | 0 |
| codex vs claude | 60 | 55 | 0 | 5 | 0 |

## Aggregate across all matched hosted models (3 models × 20 tasks × 3 repeats)

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 180 | 178 | 98.9% | 6552ms | 5.5 | 595 | 85 |
| opencode | 180 | 179 | 99.4% | 3302ms | 3.2 | 420 | 9 |
| codex | 180 | 173 | 96.1% | 7208ms | 2.7 | 480 | 103 |
| claude | 180 | 180 | 100.0% | 5107ms | 5.3 | 441 | 12 |

### Aggregate pairwise head-to-head

| Pair | Compared | Both passed | Only first | Only second | Both failed |
|---|---:|---:|---:|---:|---:|
| vibecode2 vs opencode | 180 | 177 | 1 | 2 | 0 |
| vibecode2 vs codex | 180 | 171 | 7 | 2 | 0 |
| vibecode2 vs claude | 180 | 178 | 0 | 2 | 0 |
| opencode vs codex | 180 | 172 | 7 | 1 | 0 |
| opencode vs claude | 180 | 179 | 0 | 1 | 0 |
| codex vs claude | 180 | 173 | 0 | 7 | 0 |

