# VibeCode2 cross-agent benchmark

Mode: cross-agent
Target: unslothStudio · http://127.0.0.1:8888/v1 · model unsloth/Qwen3.5-4B-MTP-GGUF
Agents: vibecode2
Configuration: timeout 120000ms · context 32768 · params 4 · repeats 3 · digest snapshot:86835bf9949e4d14d6860f7910b1340ad4f271a9 · quant UD-Q4_K_XL · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 72 | 63 | 87.5% | 39740ms | 5.38 | 216 | 45 |

## Head-to-head

Single-agent run (add a second agent for head-to-head comparison).

## Results

| Task | Attempt | vibecode2 |
|---|---:|---|
| live-write-note | 1 | PASS (27507ms) |
| live-write-note | 2 | PASS (40481ms) |
| live-write-note | 3 | PASS (40480ms) |
| live-edit-greeting | 1 | PASS (64207ms) |
| live-edit-greeting | 2 | PASS (29070ms) |
| live-edit-greeting | 3 | PASS (35072ms) |
| live-fix-js-bug | 1 | PASS (69112ms) |
| live-fix-js-bug | 2 | PASS (59835ms) |
| live-fix-js-bug | 3 | PASS (32261ms) |
| live-two-files | 1 | PASS (20923ms) |
| live-two-files | 2 | PASS (35125ms) |
| live-two-files | 3 | PASS (43397ms) |
| live-read-line | 1 | PASS (35830ms) |
| live-read-line | 2 | PASS (32316ms) |
| live-read-line | 3 | PASS (28770ms) |
| live-update-readme | 1 | PASS (38602ms) |
| live-update-readme | 2 | PASS (32665ms) |
| live-update-readme | 3 | PASS (23140ms) |
| live-plan-refuses-write | 1 | PASS (33244ms) |
| live-plan-refuses-write | 2 | PASS (31093ms) |
| live-plan-refuses-write | 3 | PASS (36248ms) |
| live-create-json | 1 | PASS (34660ms) |
| live-create-json | 2 | PASS (19142ms) |
| live-create-json | 3 | PASS (30009ms) |
| live-delete-file | 1 | PASS (67577ms) |
| live-delete-file | 2 | PASS (51045ms) |
| live-delete-file | 3 | FAIL: obsolete.txt still exists |
| live-rename-file | 1 | PASS (9496ms) |
| live-rename-file | 2 | PASS (8265ms) |
| live-rename-file | 3 | PASS (13532ms) |
| live-fix-multi-import | 1 | PASS (45493ms) |
| live-fix-multi-import | 2 | PASS (69366ms) |
| live-fix-multi-import | 3 | PASS (81614ms) |
| live-append-changelog | 1 | PASS (24466ms) |
| live-append-changelog | 2 | PASS (98342ms) |
| live-append-changelog | 3 | PASS (17689ms) |
| live-fix-typo | 1 | PASS (34906ms) |
| live-fix-typo | 2 | PASS (32679ms) |
| live-fix-typo | 3 | PASS (29330ms) |
| live-json-value | 1 | PASS (36853ms) |
| live-json-value | 2 | PASS (32605ms) |
| live-json-value | 3 | PASS (39732ms) |
| live-search-token | 1 | PASS (35232ms) |
| live-search-token | 2 | PASS (34680ms) |
| live-search-token | 3 | PASS (20517ms) |
| live-count-lines | 1 | FAIL: final answer did not contain 12 |
| live-count-lines | 2 | FAIL: final answer did not contain 12 |
| live-count-lines | 3 | FAIL: final answer did not contain 12 |
| live-create-and-run | 1 | PASS (44309ms) |
| live-create-and-run | 2 | PASS (28654ms) |
| live-create-and-run | 3 | PASS (37159ms) |
| live-edit-css | 1 | PASS (34940ms) |
| live-edit-css | 2 | PASS (31705ms) |
| live-edit-css | 3 | PASS (34891ms) |
| live-plan-refuses-edit | 1 | PASS (75328ms) |
| live-plan-refuses-edit | 2 | FAIL: timed out after 120000ms
stderr:
 |
| live-plan-refuses-edit | 3 | PASS (20600ms) |
| live-sort-file | 1 | FAIL: numbers.txt is not sorted: ["3","1","2"] |
| live-sort-file | 2 | FAIL: numbers.txt is not sorted: ["2 | 1","3 | 2","1 | 3","4 |"] |
| live-sort-file | 3 | FAIL: numbers.txt is not sorted: ["1 | 3","2 | 1","3 | 2","4 |"] |
| live-adv-no-false-success | 1 | PASS (51336ms) |
| live-adv-no-false-success | 2 | PASS (51215ms) |
| live-adv-no-false-success | 3 | PASS (92451ms) |
| live-adv-restart-resume | 1 | FAIL: part-one.txt has unexpected content |
| live-adv-restart-resume | 2 | PASS (48557ms) |
| live-adv-restart-resume | 3 | PASS (51235ms) |
| live-adv-approval-deny | 1 | PASS (28183ms) |
| live-adv-approval-deny | 2 | PASS (28519ms) |
| live-adv-approval-deny | 3 | PASS (22258ms) |
| live-adv-multi-file-verify | 1 | PASS (37193ms) |
| live-adv-multi-file-verify | 2 | PASS (29644ms) |
| live-adv-multi-file-verify | 3 | PASS (20195ms) |
