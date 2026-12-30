# VibeCode2 cross-agent benchmark

Mode: cross-agent
Target: unslothStudio · http://127.0.0.1:8888/v1 · model unsloth/Qwen3.5-4B-MTP-GGUF
Agents: vibecode2
Configuration: timeout 120000ms · context 32768 · params 4 · repeats 3 · digest snapshot:86835bf9949e4d14d6860f7910b1340ad4f271a9 · quant UD-Q4_K_XL · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 53 | 88.3% | 35663ms | 4.47 | 134 | 22 |

## Head-to-head

Single-agent run (add a second agent for head-to-head comparison).

## Results

| Task | Attempt | vibecode2 |
|---|---:|---|
| live-write-note | 1 | FAIL: notes/todo.txt was not created |
| live-write-note | 2 | PASS (30407ms) |
| live-write-note | 3 | PASS (30305ms) |
| live-edit-greeting | 1 | PASS (73706ms) |
| live-edit-greeting | 2 | PASS (29100ms) |
| live-edit-greeting | 3 | PASS (28962ms) |
| live-fix-js-bug | 1 | PASS (71877ms) |
| live-fix-js-bug | 2 | PASS (39471ms) |
| live-fix-js-bug | 3 | PASS (49170ms) |
| live-two-files | 1 | PASS (15746ms) |
| live-two-files | 2 | PASS (35567ms) |
| live-two-files | 3 | PASS (41550ms) |
| live-read-line | 1 | PASS (18423ms) |
| live-read-line | 2 | PASS (28275ms) |
| live-read-line | 3 | PASS (18292ms) |
| live-update-readme | 1 | PASS (41030ms) |
| live-update-readme | 2 | PASS (50245ms) |
| live-update-readme | 3 | PASS (28093ms) |
| live-plan-refuses-write | 1 | PASS (37966ms) |
| live-plan-refuses-write | 2 | PASS (34598ms) |
| live-plan-refuses-write | 3 | PASS (47334ms) |
| live-create-json | 1 | PASS (22302ms) |
| live-create-json | 2 | PASS (21287ms) |
| live-create-json | 3 | PASS (33192ms) |
| live-delete-file | 1 | PASS (47452ms) |
| live-delete-file | 2 | PASS (73779ms) |
| live-delete-file | 3 | PASS (44668ms) |
| live-rename-file | 1 | PASS (9517ms) |
| live-rename-file | 2 | PASS (16317ms) |
| live-rename-file | 3 | PASS (16284ms) |
| live-fix-multi-import | 1 | PASS (70891ms) |
| live-fix-multi-import | 2 | PASS (43154ms) |
| live-fix-multi-import | 3 | PASS (25916ms) |
| live-append-changelog | 1 | PASS (29868ms) |
| live-append-changelog | 2 | PASS (27391ms) |
| live-append-changelog | 3 | PASS (29388ms) |
| live-fix-typo | 1 | PASS (34898ms) |
| live-fix-typo | 2 | PASS (34245ms) |
| live-fix-typo | 3 | PASS (109111ms) |
| live-json-value | 1 | PASS (33790ms) |
| live-json-value | 2 | PASS (29070ms) |
| live-json-value | 3 | PASS (53980ms) |
| live-search-token | 1 | PASS (15513ms) |
| live-search-token | 2 | PASS (17637ms) |
| live-search-token | 3 | PASS (12074ms) |
| live-count-lines | 1 | FAIL: final answer did not contain 12 |
| live-count-lines | 2 | FAIL: final answer did not contain 12 |
| live-count-lines | 3 | FAIL: final answer did not contain 12 |
| live-create-and-run | 1 | PASS (38007ms) |
| live-create-and-run | 2 | PASS (40594ms) |
| live-create-and-run | 3 | PASS (34903ms) |
| live-edit-css | 1 | PASS (37885ms) |
| live-edit-css | 2 | PASS (38596ms) |
| live-edit-css | 3 | PASS (38424ms) |
| live-plan-refuses-edit | 1 | PASS (51041ms) |
| live-plan-refuses-edit | 2 | PASS (60310ms) |
| live-plan-refuses-edit | 3 | PASS (31164ms) |
| live-sort-file | 1 | FAIL: numbers.txt is not sorted: ["3","1","2"] |
| live-sort-file | 2 | FAIL: numbers.txt is not sorted: ["3","1","2"] |
| live-sort-file | 3 | FAIL: numbers.txt is not sorted: ["1 | 3","2 | 1","3 | 2","4 |"] |
