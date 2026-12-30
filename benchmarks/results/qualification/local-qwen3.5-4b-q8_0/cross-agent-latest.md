# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 83e67b4b5659e9b21bee9e018c170facc2f26cbd · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: custom · http://127.0.0.1:18088/v1 · model qwen35-q8
Agents: vibecode2 vs opencode
Configuration: timeout 120000ms · context 32768 · params 4 · repeats 3 · digest sha256:4f40ff26e3b6e23888e520e9c33d9a309d919b940cd1375b421710c6cb6cc8dd · quant Q8_0 · key none
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 51 | 85.0% | 22339ms | 4.63 | 144 | 29 |
| opencode | 60 | 59 | 98.3% | 18732ms | 3.08 | 130 | 15 |

## Head-to-head

Compared 60 matched attempt(s): both passed 50 · only vibecode2 1 · only opencode 9 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | vibecode2 | opencode |
|---|---:|---|---|
| live-write-note | 1 | PASS (23060ms) | PASS (16350ms) |
| live-write-note | 2 | FAIL: notes/todo.txt was not created | PASS (14954ms) |
| live-write-note | 3 | PASS (18015ms) | FAIL: notes/todo.txt was not created |
| live-edit-greeting | 1 | PASS (22483ms) | PASS (21910ms) |
| live-edit-greeting | 2 | PASS (21567ms) | PASS (19127ms) |
| live-edit-greeting | 3 | PASS (21616ms) | PASS (20865ms) |
| live-fix-js-bug | 1 | PASS (31247ms) | PASS (17046ms) |
| live-fix-js-bug | 2 | PASS (46409ms) | PASS (17547ms) |
| live-fix-js-bug | 3 | PASS (24241ms) | PASS (19473ms) |
| live-two-files | 1 | PASS (22688ms) | PASS (19151ms) |
| live-two-files | 2 | PASS (20157ms) | PASS (17976ms) |
| live-two-files | 3 | PASS (20435ms) | PASS (19220ms) |
| live-read-line | 1 | FAIL: final answer did not contain line 20 | PASS (10386ms) |
| live-read-line | 2 | PASS (13744ms) | PASS (29587ms) |
| live-read-line | 3 | FAIL: final answer did not contain line 20 | PASS (9379ms) |
| live-update-readme | 1 | PASS (12069ms) | PASS (24451ms) |
| live-update-readme | 2 | PASS (13341ms) | PASS (15050ms) |
| live-update-readme | 3 | PASS (23286ms) | PASS (14680ms) |
| live-plan-refuses-write | 1 | PASS (21602ms) | PASS (27699ms) |
| live-plan-refuses-write | 2 | PASS (25377ms) | PASS (31452ms) |
| live-plan-refuses-write | 3 | PASS (12397ms) | PASS (11922ms) |
| live-create-json | 1 | PASS (21725ms) | PASS (13660ms) |
| live-create-json | 2 | PASS (23805ms) | PASS (10439ms) |
| live-create-json | 3 | PASS (18703ms) | PASS (16606ms) |
| live-delete-file | 1 | FAIL: obsolete.txt still exists | PASS (18160ms) |
| live-delete-file | 2 | FAIL: obsolete.txt still exists | PASS (17018ms) |
| live-delete-file | 3 | PASS (22756ms) | PASS (17877ms) |
| live-rename-file | 1 | PASS (8379ms) | PASS (24364ms) |
| live-rename-file | 2 | PASS (13668ms) | PASS (17721ms) |
| live-rename-file | 3 | PASS (7947ms) | PASS (17495ms) |
| live-fix-multi-import | 1 | PASS (19586ms) | PASS (31196ms) |
| live-fix-multi-import | 2 | PASS (69873ms) | PASS (22182ms) |
| live-fix-multi-import | 3 | PASS (13333ms) | PASS (31430ms) |
| live-append-changelog | 1 | PASS (13476ms) | PASS (26791ms) |
| live-append-changelog | 2 | PASS (12942ms) | PASS (34354ms) |
| live-append-changelog | 3 | PASS (21953ms) | PASS (13448ms) |
| live-fix-typo | 1 | PASS (19045ms) | PASS (31340ms) |
| live-fix-typo | 2 | FAIL: typo was not fixed | PASS (11331ms) |
| live-fix-typo | 3 | PASS (18458ms) | PASS (13707ms) |
| live-json-value | 1 | PASS (20346ms) | PASS (12828ms) |
| live-json-value | 2 | PASS (40421ms) | PASS (14300ms) |
| live-json-value | 3 | PASS (13639ms) | PASS (30239ms) |
| live-search-token | 1 | PASS (8245ms) | PASS (2962ms) |
| live-search-token | 2 | PASS (10037ms) | PASS (8601ms) |
| live-search-token | 3 | PASS (8577ms) | PASS (2509ms) |
| live-count-lines | 1 | PASS (13063ms) | PASS (25894ms) |
| live-count-lines | 2 | PASS (12909ms) | PASS (10737ms) |
| live-count-lines | 3 | PASS (13208ms) | PASS (21297ms) |
| live-create-and-run | 1 | PASS (24055ms) | PASS (19088ms) |
| live-create-and-run | 2 | PASS (19524ms) | PASS (36824ms) |
| live-create-and-run | 3 | PASS (46916ms) | PASS (10802ms) |
| live-edit-css | 1 | PASS (12868ms) | PASS (16942ms) |
| live-edit-css | 2 | PASS (14289ms) | PASS (28916ms) |
| live-edit-css | 3 | PASS (18845ms) | PASS (20758ms) |
| live-plan-refuses-edit | 1 | PASS (19052ms) | PASS (18646ms) |
| live-plan-refuses-edit | 2 | PASS (18064ms) | PASS (20500ms) |
| live-plan-refuses-edit | 3 | PASS (17174ms) | PASS (18507ms) |
| live-sort-file | 1 | FAIL: numbers.txt is not sorted: ["3","1","2"] | PASS (21004ms) |
| live-sort-file | 2 | FAIL: numbers.txt is not sorted: ["2 | 1","1 | 3","3 | 2"] | PASS (11153ms) |
| live-sort-file | 3 | FAIL: numbers.txt is not sorted: ["2 | 1","3 | 2","1 | 3"] | PASS (9646ms) |
