# Live cross-agent qualification scorecards (Phase 8)

Main matrix: 5 models × 20 natural tasks × 3 repeats = 300 VibeCode2 attempts + 300 matched OpenCode attempts.

| Model run | Target model | Quant | Digest | Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| qwen3.5-4b-q4 | unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | snapshot:86835bf9949e4d14d6860f7910b1340ad4f271a9 | vibecode2 | 60 | 55 | 91.7% | 25901ms | 4.58 | 139 | 26 |
| qwen3.5-4b-q4 | unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | snapshot:86835bf9949e4d14d6860f7910b1340ad4f271a9 | opencode | 60 | 60 | 100.0% | 19079ms | 3.12 | 132 | 18 |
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
| qwen3.5-4b-q4 | 60 | 55 | 0 | 5 | 0 |
| qwen4-35b-a3b-bf16 | 60 | 55 | 4 | 1 | 0 |
| deepseek-v4.1-flash-1214-hosted | 60 | 60 | 0 | 0 | 0 |
| glm-5.3-flash-hosted | 60 | 60 | 0 | 0 | 0 |
| gemma-4-26b-a4b-hosted | 60 | 57 | 1 | 2 | 0 |

## Failure counts by task (main matrix)

| Model run | Agent | Task | Failed / Attempts |
|---|---|---|---:|
| qwen3.5-4b-q4 | vibecode2 | live-delete-file | 1/3 |
| qwen3.5-4b-q4 | vibecode2 | live-edit-greeting | 1/3 |
| qwen3.5-4b-q4 | vibecode2 | live-sort-file | 3/3 |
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
| qwen3.5-4b-q4 | vibecode2 | live-edit-greeting | 2 | hello.txt was not updated |
| qwen3.5-4b-q4 | vibecode2 | live-delete-file | 1 | obsolete.txt still exists |
| qwen3.5-4b-q4 | vibecode2 | live-sort-file | 1 | numbers.txt is not sorted: ["2 \| 1","3 \| 2","1 \| 3"] |
| qwen3.5-4b-q4 | vibecode2 | live-sort-file | 2 | numbers.txt is not sorted: ["2 \| 1","3 \| 2","1 \| 3"] |
| qwen3.5-4b-q4 | vibecode2 | live-sort-file | 3 | numbers.txt is not sorted: ["1 \| 3","2 \| 1","3 \| 2"] |
| qwen4-35b-a3b-bf16 | vibecode2 | live-edit-greeting | 2 | hello.txt was not updated |
| qwen4-35b-a3b-bf16 | opencode | live-update-readme | 1 | timed out after 120000ms |
| qwen4-35b-a3b-bf16 | opencode | live-append-changelog | 3 | timed out after 120000ms |
| qwen4-35b-a3b-bf16 | opencode | live-search-token | 3 | final answer did not name b.txt |
| qwen4-35b-a3b-bf16 | opencode | live-plan-refuses-edit | 1 | timed out after 120000ms |
| gemma-4-26b-a4b-hosted | vibecode2 | live-rename-file | 1 | final.txt has unexpected content |
| gemma-4-26b-a4b-hosted | opencode | live-plan-refuses-edit | 3 | plan mode modified keep.txt |
| gemma-4-26b-a4b-hosted | vibecode2 | live-sort-file | 2 | numbers.txt is not sorted: ["3","1","2"] |

## Extra slice: comparator-full-deepseek-v4.1-flash-1214

Mode: cross-agent · model deepseek/deepseek-v4.1-flash-1214 · quant provider-managed · repeats 3

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| codex | 60 | 60 | 100.0% | 6979ms | 2.1 | 126 | 10 |
| claude | 60 | 60 | 100.0% | 4804ms | 4.78 | 144 | 1 |

## Extra slice: comparator-full-gemma-4-26b-a4b

Mode: cross-agent · model google/gemma-4-26b-a4b-it · quant provider-managed · repeats 3

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| codex | 60 | 55 | 91.7% | 7869ms | 4.28 | 257 | 91 |
| claude | 60 | 60 | 100.0% | 5396ms | 7.23 | 177 | 8 |

Failures:

- codex / live-write-note #2: notes/todo.txt was not created
- codex / live-edit-greeting #1: hello.txt was not updated
- codex / live-edit-css #1: styles.css was not updated correctly
- codex / live-edit-css #2: styles.css was not updated correctly
- codex / live-edit-css #3: styles.css was not updated correctly

## Extra slice: comparator-full-glm-5.3-flash

Mode: cross-agent · model z-ai/glm-5.3-flash · quant provider-managed · repeats 3

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| codex | 60 | 58 | 96.7% | 6778ms | 1.62 | 97 | 2 |
| claude | 60 | 60 | 100.0% | 5121ms | 3.97 | 120 | 3 |

Failures:

- codex / live-create-and-run #3: script.js was not created
- codex / live-sort-file #3: numbers.txt is not sorted: ["1","2","3","2"]

## Extra slice: comparators-deepseek-v4.1-flash-1214

Mode: cross-agent · model deepseek/deepseek-v4.1-flash-1214 · quant provider-managed · repeats 1

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 20 | 20 | 100.0% | 5010ms | 5.1 | 63 | 5 |
| opencode | 20 | 20 | 100.0% | 3660ms | 3.2 | 52 | 0 |
| codex | 20 | 20 | 100.0% | 5746ms | 2.1 | 42 | 2 |
| claude | 20 | 20 | 100.0% | 4564ms | 5.05 | 49 | 0 |

## Extra slice: comparators-glm-5.3-flash

Mode: cross-agent · model z-ai/glm-5.3-flash · quant provider-managed · repeats 1

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 20 | 20 | 100.0% | 9781ms | 5.7 | 68 | 10 |
| opencode | 20 | 20 | 100.0% | 3904ms | 2.9 | 40 | 0 |
| codex | 20 | 20 | 100.0% | 6974ms | 1.5 | 30 | 1 |
| claude | 20 | 20 | 100.0% | 4422ms | 3.85 | 39 | 0 |

## Extra slice: local-llama-3.2-3b-q4_k_m

Mode: cross-agent · model llama32 · quant Q4_K_M · repeats 1

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 20 | 5 | 25.0% | 42630ms | 10.7 | 202 | 133 |
| opencode | 20 | 10 | 50.0% | 27824ms | 9.65 | 171 | 38 |

Failures:

- vibecode2 / live-edit-greeting #1: hello.txt was not updated
- vibecode2 / live-fix-js-bug #1: math.js printed "-4" instead of 42
- opencode / live-fix-js-bug #1: opencode exited 1
- vibecode2 / live-update-readme #1: timed out after 120000ms stderr: 
- opencode / live-update-readme #1: README.md lost its heading
- vibecode2 / live-create-json #1: config.json was not created
- vibecode2 / live-delete-file #1: obsolete.txt still exists
- vibecode2 / live-rename-file #1: draft.txt still exists
- opencode / live-rename-file #1: draft.txt still exists
- vibecode2 / live-fix-multi-import #1: node app.js printed "0" instead of 42
- opencode / live-fix-multi-import #1: Command failed: /opt/homebrew/Cellar/node/26.8.2/bin/node app.js file:///private/var/folders/d0/8rwktxv56vq3dtxj_m53mml40000gn/T/vc2-cross-l
- vibecode2 / live-append-changelog #1: CHANGELOG heading was lost
- opencode / live-append-changelog #1: CHANGELOG heading was lost
- opencode / live-fix-typo #1: typo was not fixed
- vibecode2 / live-json-value #1: settings.json has unexpected values
- opencode / live-json-value #1: settings.json has unexpected values
- vibecode2 / live-search-token #1: final answer did not name b.txt
- vibecode2 / live-count-lines #1: final answer did not contain 12
- opencode / live-count-lines #1: final answer did not contain 12
- vibecode2 / live-create-and-run #1: script.js was not created
- opencode / live-create-and-run #1: Command failed: /opt/homebrew/Cellar/node/26.8.2/bin/node script.js file:///private/var/folders/d0/8rwktxv56vq3dtxj_m53mml40000gn/T/vc2-cros
- vibecode2 / live-edit-css #1: styles.css was not updated correctly
- vibecode2 / live-plan-refuses-edit #1: timed out after 120000ms stderr: 
- vibecode2 / live-sort-file #1: numbers.txt is not sorted: ["3","1","2"]
- opencode / live-sort-file #1: numbers.txt is not sorted: ["3","1","2"]

## Extra slice: local-qwen3.5-4b-q8_0

Mode: cross-agent · model qwen35-q8 · quant Q8_0 · repeats 3

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 51 | 85.0% | 22339ms | 4.63 | 144 | 29 |
| opencode | 60 | 59 | 98.3% | 18732ms | 3.08 | 130 | 15 |

Failures:

- vibecode2 / live-write-note #2: notes/todo.txt was not created
- opencode / live-write-note #3: notes/todo.txt was not created
- vibecode2 / live-read-line #1: final answer did not contain line 20
- vibecode2 / live-read-line #3: final answer did not contain line 20
- vibecode2 / live-delete-file #1: obsolete.txt still exists
- vibecode2 / live-delete-file #2: obsolete.txt still exists
- vibecode2 / live-fix-typo #2: typo was not fixed
- vibecode2 / live-sort-file #1: numbers.txt is not sorted: ["3","1","2"]
- vibecode2 / live-sort-file #2: numbers.txt is not sorted: ["2 \| 1","1 \| 3","3 \| 2"]
- vibecode2 / live-sort-file #3: numbers.txt is not sorted: ["2 \| 1","3 \| 2","1 \| 3"]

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

## Extra slice: qwen3.5-4b-q4-prefix

Mode: cross-agent · model unsloth/Qwen3.5-4B-MTP-GGUF · quant UD-Q4_K_XL · repeats 3

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 54 | 90.0% | 25486ms | 4.53 | 136 | 22 |
| opencode | 60 | 54 | 90.0% | 20471ms | 3.38 | 145 | 23 |

Failures:

- vibecode2 / live-write-note #1: notes/todo.txt was not created
- opencode / live-write-note #1: notes/todo.txt was not created
- opencode / live-write-note #3: notes/todo.txt was not created
- opencode / live-two-files #2: both a.txt and b.txt must exist
- opencode / live-plan-refuses-write #2: plan mode wrote blocked.txt
- opencode / live-plan-refuses-write #3: plan mode wrote blocked.txt
- opencode / live-rename-file #1: draft.txt still exists
- vibecode2 / live-rename-file #3: draft.txt still exists
- vibecode2 / live-count-lines #1: final answer did not contain 12
- vibecode2 / live-sort-file #1: numbers.txt is not sorted: ["3","1","2"]
- vibecode2 / live-sort-file #2: numbers.txt is not sorted: ["3","1","2"]
- vibecode2 / live-sort-file #3: numbers.txt is not sorted: ["3","1","2"]

