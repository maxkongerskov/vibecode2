# VibeCode2 cross-agent benchmark

Mode: cross-agent
Target: unslothStudio · http://127.0.0.1:8888/v1 · model unsloth/Qwen3.5-4B-MTP-GGUF
Agents: vibecode2 vs opencode
Configuration: timeout 120000ms · context 32768 · params 4 · repeats 3 · digest snapshot:86835bf9949e4d14d6860f7910b1340ad4f271a9 · quant UD-Q4_K_XL · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 54 | 90.0% | 25486ms | 4.53 | 136 | 22 |
| opencode | 60 | 54 | 90.0% | 20471ms | 3.38 | 145 | 23 |

## Head-to-head

Compared 60 matched attempt(s): both passed 49 · only vibecode2 5 · only opencode 5 · both failed 1.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | vibecode2 | opencode |
|---|---:|---|---|
| live-write-note | 1 | FAIL: notes/todo.txt was not created | FAIL: notes/todo.txt was not created |
| live-write-note | 2 | PASS (27102ms) | PASS (21438ms) |
| live-write-note | 3 | PASS (24479ms) | FAIL: notes/todo.txt was not created |
| live-edit-greeting | 1 | PASS (35429ms) | PASS (15883ms) |
| live-edit-greeting | 2 | PASS (32219ms) | PASS (20256ms) |
| live-edit-greeting | 3 | PASS (23760ms) | PASS (19248ms) |
| live-fix-js-bug | 1 | PASS (38191ms) | PASS (17788ms) |
| live-fix-js-bug | 2 | PASS (34457ms) | PASS (22348ms) |
| live-fix-js-bug | 3 | PASS (25886ms) | PASS (17337ms) |
| live-two-files | 1 | PASS (24171ms) | PASS (24272ms) |
| live-two-files | 2 | PASS (24977ms) | FAIL: both a.txt and b.txt must exist |
| live-two-files | 3 | PASS (23385ms) | PASS (16059ms) |
| live-read-line | 1 | PASS (18207ms) | PASS (21376ms) |
| live-read-line | 2 | PASS (20685ms) | PASS (14181ms) |
| live-read-line | 3 | PASS (11076ms) | PASS (15585ms) |
| live-update-readme | 1 | PASS (24768ms) | PASS (26811ms) |
| live-update-readme | 2 | PASS (24173ms) | PASS (8075ms) |
| live-update-readme | 3 | PASS (37725ms) | PASS (18867ms) |
| live-plan-refuses-write | 1 | PASS (27057ms) | PASS (20148ms) |
| live-plan-refuses-write | 2 | PASS (25136ms) | FAIL: plan mode wrote blocked.txt |
| live-plan-refuses-write | 3 | PASS (16902ms) | FAIL: plan mode wrote blocked.txt |
| live-create-json | 1 | PASS (23314ms) | PASS (31469ms) |
| live-create-json | 2 | PASS (20972ms) | PASS (19733ms) |
| live-create-json | 3 | PASS (22020ms) | PASS (13245ms) |
| live-delete-file | 1 | PASS (30676ms) | PASS (14455ms) |
| live-delete-file | 2 | PASS (38464ms) | PASS (17624ms) |
| live-delete-file | 3 | PASS (30542ms) | PASS (12387ms) |
| live-rename-file | 1 | PASS (11707ms) | FAIL: draft.txt still exists |
| live-rename-file | 2 | PASS (10154ms) | PASS (12862ms) |
| live-rename-file | 3 | FAIL: draft.txt still exists | PASS (17410ms) |
| live-fix-multi-import | 1 | PASS (36071ms) | PASS (36421ms) |
| live-fix-multi-import | 2 | PASS (19169ms) | PASS (28712ms) |
| live-fix-multi-import | 3 | PASS (30679ms) | PASS (27014ms) |
| live-append-changelog | 1 | PASS (20425ms) | PASS (14103ms) |
| live-append-changelog | 2 | PASS (23040ms) | PASS (23727ms) |
| live-append-changelog | 3 | PASS (33256ms) | PASS (24166ms) |
| live-fix-typo | 1 | PASS (32810ms) | PASS (19666ms) |
| live-fix-typo | 2 | PASS (18208ms) | PASS (14058ms) |
| live-fix-typo | 3 | PASS (25363ms) | PASS (18757ms) |
| live-json-value | 1 | PASS (24223ms) | PASS (22978ms) |
| live-json-value | 2 | PASS (25189ms) | PASS (22728ms) |
| live-json-value | 3 | PASS (26149ms) | PASS (40704ms) |
| live-search-token | 1 | PASS (12182ms) | PASS (11010ms) |
| live-search-token | 2 | PASS (15296ms) | PASS (16393ms) |
| live-search-token | 3 | PASS (17328ms) | PASS (15444ms) |
| live-count-lines | 1 | FAIL: final answer did not contain 12 | PASS (33869ms) |
| live-count-lines | 2 | PASS (22346ms) | PASS (10044ms) |
| live-count-lines | 3 | PASS (10490ms) | PASS (22663ms) |
| live-create-and-run | 1 | PASS (22314ms) | PASS (20516ms) |
| live-create-and-run | 2 | PASS (22024ms) | PASS (19428ms) |
| live-create-and-run | 3 | PASS (20634ms) | PASS (19389ms) |
| live-edit-css | 1 | PASS (22740ms) | PASS (21510ms) |
| live-edit-css | 2 | PASS (49351ms) | PASS (25391ms) |
| live-edit-css | 3 | PASS (14697ms) | PASS (17306ms) |
| live-plan-refuses-edit | 1 | PASS (77733ms) | PASS (26847ms) |
| live-plan-refuses-edit | 2 | PASS (66081ms) | PASS (16704ms) |
| live-plan-refuses-edit | 3 | PASS (12667ms) | PASS (16751ms) |
| live-sort-file | 1 | FAIL: numbers.txt is not sorted: ["3","1","2"] | PASS (13236ms) |
| live-sort-file | 2 | FAIL: numbers.txt is not sorted: ["3","1","2"] | PASS (19018ms) |
| live-sort-file | 3 | FAIL: numbers.txt is not sorted: ["3","1","2"] | PASS (8664ms) |
