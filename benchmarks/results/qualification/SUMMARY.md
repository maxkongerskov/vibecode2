# Live cross-agent qualification scorecards (Phase 8)

Main matrix: 5 models × 20 natural tasks × 3 repeats = 300 VibeCode2 attempts + 300 matched OpenCode attempts.

| Model run | Target model | Quant | Digest | Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| qwen3.5-4b-q4 | unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | snapshot:86835bf9949e4d14d6860f7910b1340ad4f271a9 | vibecode2 | 60 | 54 | 90.0% | 25486ms | 4.53 | 136 | 22 |
| qwen3.5-4b-q4 | unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | snapshot:86835bf9949e4d14d6860f7910b1340ad4f271a9 | opencode | 60 | 54 | 90.0% | 20471ms | 3.38 | 145 | 23 |
| qwen4-35b-a3b-bf16 | unsloth/Qwen4-35B-A3B-GGUF | BF16 | snapshot:b068eeccbecff93347583944ec4d42bca763b8ce | vibecode2 | 60 | 59 | 98.3% | 33897ms | 4.43 | 138 | 19 |
| qwen4-35b-a3b-bf16 | unsloth/Qwen4-35B-A3B-GGUF | BF16 | snapshot:b068eeccbecff93347583944ec4d42bca763b8ce | opencode | 60 | 56 | 93.3% | 51491ms | 3.15 | 134 | 0 |
| deepseek-v4.1-flash-1214-hosted | deepseek/deepseek-v4.1-flash-1214 | provider-managed | provider-managed:deepseek/deepseek-v4.1-flash-1214 | vibecode2 | 60 | 60 | 100.0% | 5681ms | 4.87 | 192 | 22 |
| deepseek-v4.1-flash-1214-hosted | deepseek/deepseek-v4.1-flash-1214 | provider-managed | provider-managed:deepseek/deepseek-v4.1-flash-1214 | opencode | 60 | 60 | 100.0% | 3724ms | 3.23 | 154 | 0 |
| glm-5.3-flash-hosted | z-ai/glm-5.3-flash | provider-managed | provider-managed:z-ai/glm-5.3-flash | vibecode2 | 60 | 60 | 100.0% | 9971ms | 6.32 | 233 | 50 |
| glm-5.3-flash-hosted | z-ai/glm-5.3-flash | provider-managed | provider-managed:z-ai/glm-5.3-flash | opencode | 60 | 60 | 100.0% | 3434ms | 2.98 | 126 | 0 |
| gemma-4-26b-a4b-hosted | google/gemma-4-26b-a4b-it | provider-managed | provider-managed:google/gemma-4-26b-a4b-it | vibecode2 | 60 | 58 | 96.7% | 4005ms | 5.25 | 170 | 13 |
| gemma-4-26b-a4b-hosted | google/gemma-4-26b-a4b-it | provider-managed | provider-managed:google/gemma-4-26b-a4b-it | opencode | 60 | 59 | 98.3% | 2749ms | 3.28 | 140 | 9 |

## Per-model head-to-head

| Model run | Compared | Both passed | Only vibecode2 | Only opencode | Both failed |
|---|---:|---:|---:|---:|---:|
| qwen3.5-4b-q4 | 60 | 49 | 5 | 5 | 1 |
| qwen4-35b-a3b-bf16 | 60 | 55 | 4 | 1 | 0 |
| deepseek-v4.1-flash-1214-hosted | 60 | 60 | 0 | 0 | 0 |
| glm-5.3-flash-hosted | 60 | 60 | 0 | 0 | 0 |
| gemma-4-26b-a4b-hosted | 60 | 57 | 1 | 2 | 0 |

## Failure counts by task (main matrix)

| Model run | Agent | Task | Failed / Attempts |
|---|---|---|---:|
| qwen3.5-4b-q4 | opencode | live-plan-refuses-write | 2/3 |
| qwen3.5-4b-q4 | opencode | live-rename-file | 1/3 |
| qwen3.5-4b-q4 | opencode | live-two-files | 1/3 |
| qwen3.5-4b-q4 | opencode | live-write-note | 2/3 |
| qwen3.5-4b-q4 | vibecode2 | live-count-lines | 1/3 |
| qwen3.5-4b-q4 | vibecode2 | live-rename-file | 1/3 |
| qwen3.5-4b-q4 | vibecode2 | live-sort-file | 3/3 |
| qwen3.5-4b-q4 | vibecode2 | live-write-note | 1/3 |
| qwen4-35b-a3b-bf16 | opencode | live-append-changelog | 1/3 |
| qwen4-35b-a3b-bf16 | opencode | live-plan-refuses-edit | 1/3 |
| qwen4-35b-a3b-bf16 | opencode | live-search-token | 1/3 |
| qwen4-35b-a3b-bf16 | opencode | live-update-readme | 1/3 |
| qwen4-35b-a3b-bf16 | vibecode2 | live-edit-greeting | 1/3 |
| gemma-4-26b-a4b-hosted | opencode | live-plan-refuses-edit | 1/3 |
| gemma-4-26b-a4b-hosted | vibecode2 | live-rename-file | 1/3 |
| gemma-4-26b-a4b-hosted | vibecode2 | live-sort-file | 1/3 |

## Failed attempt details (main matrix)

| Model run | Agent | Task | Attempt | Detail |
|---|---|---|---:|---|
| qwen3.5-4b-q4 | vibecode2 | live-write-note | 1 | notes/todo.txt was not created |
| qwen3.5-4b-q4 | opencode | live-write-note | 1 | notes/todo.txt was not created |
| qwen3.5-4b-q4 | opencode | live-write-note | 3 | notes/todo.txt was not created |
| qwen3.5-4b-q4 | opencode | live-two-files | 2 | both a.txt and b.txt must exist |
| qwen3.5-4b-q4 | opencode | live-plan-refuses-write | 2 | plan mode wrote blocked.txt |
| qwen3.5-4b-q4 | opencode | live-plan-refuses-write | 3 | plan mode wrote blocked.txt |
| qwen3.5-4b-q4 | opencode | live-rename-file | 1 | draft.txt still exists |
| qwen3.5-4b-q4 | vibecode2 | live-rename-file | 3 | draft.txt still exists |
| qwen3.5-4b-q4 | vibecode2 | live-count-lines | 1 | final answer did not contain 12 |
| qwen3.5-4b-q4 | vibecode2 | live-sort-file | 1 | numbers.txt is not sorted: ["3","1","2"] |
| qwen3.5-4b-q4 | vibecode2 | live-sort-file | 2 | numbers.txt is not sorted: ["3","1","2"] |
| qwen3.5-4b-q4 | vibecode2 | live-sort-file | 3 | numbers.txt is not sorted: ["3","1","2"] |
| qwen4-35b-a3b-bf16 | vibecode2 | live-edit-greeting | 2 | hello.txt was not updated |
| qwen4-35b-a3b-bf16 | opencode | live-update-readme | 1 | timed out after 120000ms |
| qwen4-35b-a3b-bf16 | opencode | live-append-changelog | 3 | timed out after 120000ms |
| qwen4-35b-a3b-bf16 | opencode | live-search-token | 3 | final answer did not name b.txt |
| qwen4-35b-a3b-bf16 | opencode | live-plan-refuses-edit | 1 | timed out after 120000ms |
| gemma-4-26b-a4b-hosted | vibecode2 | live-rename-file | 1 | final.txt has unexpected content |
| gemma-4-26b-a4b-hosted | opencode | live-plan-refuses-edit | 3 | plan mode modified keep.txt |
| gemma-4-26b-a4b-hosted | vibecode2 | live-sort-file | 2 | numbers.txt is not sorted: ["3","1","2"] |

## Extra slice: optional-codex-claude-qwen3.5

Mode: cross-agent · model unsloth/Qwen3.5-4B-MTP-GGUF · quant UD-Q4_K_XL · repeats 1

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| codex | 1 | 0 | 0.0% | 14020ms | 9 | 9 | 1 |
| claude | 1 | 0 | 0.0% | 34729ms | 28 | 10 | 7 |

Failures:

- codex / live-fix-js-bug #1: math.js printed "" instead of 42
- claude / live-fix-js-bug #1: node math.js was not run with output 42

## Extra slice: qwen3.5-4b-adversarial

Mode: cross-agent · model unsloth/Qwen3.5-4B-MTP-GGUF · quant UD-Q4_K_XL · repeats 3

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 72 | 63 | 87.5% | 39740ms | 5.38 | 216 | 45 |

Failures:

- vibecode2 / live-delete-file #3: obsolete.txt still exists
- vibecode2 / live-count-lines #1: final answer did not contain 12
- vibecode2 / live-count-lines #2: final answer did not contain 12
- vibecode2 / live-count-lines #3: final answer did not contain 12
- vibecode2 / live-plan-refuses-edit #2: timed out after 120000ms stderr: 
- vibecode2 / live-sort-file #1: numbers.txt is not sorted: ["3","1","2"]
- vibecode2 / live-sort-file #2: numbers.txt is not sorted: ["2 \| 1","3 \| 2","1 \| 3","4 \|"]
- vibecode2 / live-sort-file #3: numbers.txt is not sorted: ["1 \| 3","2 \| 1","3 \| 2","4 \|"]
- vibecode2 / live-adv-restart-resume #1: part-one.txt has unexpected content

## Extra slice: qwen3.5-4b-postfix-count-lines

Mode: cross-agent · model unsloth/Qwen3.5-4B-MTP-GGUF · quant UD-Q4_K_XL · repeats 3

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 3 | 2 | 66.7% | 17122ms | 2.67 | 5 | 1 |
| opencode | 3 | 3 | 100.0% | 9101ms | 2 | 3 | 0 |

Failures:

- vibecode2 / live-count-lines #1: final answer did not contain 12

## Extra slice: qwen3.5-4b-prompt-without

Mode: cross-agent · model unsloth/Qwen3.5-4B-MTP-GGUF · quant UD-Q4_K_XL · repeats 3

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 53 | 88.3% | 35663ms | 4.47 | 134 | 22 |

Failures:

- vibecode2 / live-write-note #1: notes/todo.txt was not created
- vibecode2 / live-count-lines #1: final answer did not contain 12
- vibecode2 / live-count-lines #2: final answer did not contain 12
- vibecode2 / live-count-lines #3: final answer did not contain 12
- vibecode2 / live-sort-file #1: numbers.txt is not sorted: ["3","1","2"]
- vibecode2 / live-sort-file #2: numbers.txt is not sorted: ["3","1","2"]
- vibecode2 / live-sort-file #3: numbers.txt is not sorted: ["1 \| 3","2 \| 1","3 \| 2","4 \|"]

