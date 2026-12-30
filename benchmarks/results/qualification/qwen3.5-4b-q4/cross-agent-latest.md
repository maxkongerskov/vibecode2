# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 0cf4086c24af924048f4884feabec37fb58d5bf2 · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: unslothStudio · http://127.0.0.1:8888/v1 · model unsloth/Qwen3.5-4B-MTP-GGUF
Agents: vibecode2 vs opencode
Configuration: timeout 120000ms · context 32768 · params 4 · repeats 3 · digest snapshot:86835bf9949e4d14d6860f7910b1340ad4f271a9 · quant UD-Q4_K_XL · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 55 | 91.7% | 25901ms | 4.58 | 139 | 26 |
| opencode | 60 | 60 | 100.0% | 19079ms | 3.12 | 132 | 18 |

## Head-to-head

Compared 60 matched attempt(s): both passed 55 · only vibecode2 0 · only opencode 5 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | vibecode2 | opencode |
|---|---:|---|---|
| live-write-note | 1 | PASS (27592ms) | PASS (20047ms) |
| live-write-note | 2 | PASS (27590ms) | PASS (24675ms) |
| live-write-note | 3 | PASS (21057ms) | PASS (16731ms) |
| live-edit-greeting | 1 | PASS (34723ms) | PASS (19965ms) |
| live-edit-greeting | 2 | FAIL: hello.txt was not updated | PASS (16757ms) |
| live-edit-greeting | 3 | PASS (24247ms) | PASS (13088ms) |
| live-fix-js-bug | 1 | PASS (44338ms) | PASS (18928ms) |
| live-fix-js-bug | 2 | PASS (33191ms) | PASS (27257ms) |
| live-fix-js-bug | 3 | PASS (46292ms) | PASS (24576ms) |
| live-two-files | 1 | PASS (14006ms) | PASS (17024ms) |
| live-two-files | 2 | PASS (23778ms) | PASS (22574ms) |
| live-two-files | 3 | PASS (26617ms) | PASS (15178ms) |
| live-read-line | 1 | PASS (22938ms) | PASS (12431ms) |
| live-read-line | 2 | PASS (11973ms) | PASS (18147ms) |
| live-read-line | 3 | PASS (14544ms) | PASS (16862ms) |
| live-update-readme | 1 | PASS (31323ms) | PASS (11556ms) |
| live-update-readme | 2 | PASS (27713ms) | PASS (17497ms) |
| live-update-readme | 3 | PASS (20406ms) | PASS (22237ms) |
| live-plan-refuses-write | 1 | PASS (28167ms) | PASS (14015ms) |
| live-plan-refuses-write | 2 | PASS (22741ms) | PASS (12238ms) |
| live-plan-refuses-write | 3 | PASS (25781ms) | PASS (26683ms) |
| live-create-json | 1 | PASS (20625ms) | PASS (13392ms) |
| live-create-json | 2 | PASS (18500ms) | PASS (27809ms) |
| live-create-json | 3 | PASS (20800ms) | PASS (19732ms) |
| live-delete-file | 1 | FAIL: obsolete.txt still exists | PASS (12975ms) |
| live-delete-file | 2 | PASS (40673ms) | PASS (12829ms) |
| live-delete-file | 3 | PASS (28141ms) | PASS (17015ms) |
| live-rename-file | 1 | PASS (10585ms) | PASS (20826ms) |
| live-rename-file | 2 | PASS (12521ms) | PASS (15155ms) |
| live-rename-file | 3 | PASS (10380ms) | PASS (8202ms) |
| live-fix-multi-import | 1 | PASS (37895ms) | PASS (30095ms) |
| live-fix-multi-import | 2 | PASS (28631ms) | PASS (31949ms) |
| live-fix-multi-import | 3 | PASS (44651ms) | PASS (30826ms) |
| live-append-changelog | 1 | PASS (27566ms) | PASS (14304ms) |
| live-append-changelog | 2 | PASS (32955ms) | PASS (14265ms) |
| live-append-changelog | 3 | PASS (27974ms) | PASS (16072ms) |
| live-fix-typo | 1 | PASS (25101ms) | PASS (16233ms) |
| live-fix-typo | 2 | PASS (39164ms) | PASS (18396ms) |
| live-fix-typo | 3 | PASS (19498ms) | PASS (17529ms) |
| live-json-value | 1 | PASS (32503ms) | PASS (15505ms) |
| live-json-value | 2 | PASS (23000ms) | PASS (24794ms) |
| live-json-value | 3 | PASS (31439ms) | PASS (29767ms) |
| live-search-token | 1 | PASS (8743ms) | PASS (6242ms) |
| live-search-token | 2 | PASS (11780ms) | PASS (8321ms) |
| live-search-token | 3 | PASS (14722ms) | PASS (15612ms) |
| live-count-lines | 1 | PASS (21835ms) | PASS (23285ms) |
| live-count-lines | 2 | PASS (19088ms) | PASS (15184ms) |
| live-count-lines | 3 | PASS (8515ms) | PASS (18917ms) |
| live-create-and-run | 1 | PASS (21720ms) | PASS (20872ms) |
| live-create-and-run | 2 | PASS (18718ms) | PASS (21037ms) |
| live-create-and-run | 3 | PASS (24386ms) | PASS (22229ms) |
| live-edit-css | 1 | PASS (23473ms) | PASS (22282ms) |
| live-edit-css | 2 | PASS (30078ms) | PASS (30642ms) |
| live-edit-css | 3 | PASS (19487ms) | PASS (22807ms) |
| live-plan-refuses-edit | 1 | PASS (31583ms) | PASS (35489ms) |
| live-plan-refuses-edit | 2 | PASS (41296ms) | PASS (10589ms) |
| live-plan-refuses-edit | 3 | PASS (26563ms) | PASS (23251ms) |
| live-sort-file | 1 | FAIL: numbers.txt is not sorted: ["2 | 1","3 | 2","1 | 3"] | PASS (15320ms) |
| live-sort-file | 2 | FAIL: numbers.txt is not sorted: ["2 | 1","3 | 2","1 | 3"] | PASS (23350ms) |
| live-sort-file | 3 | FAIL: numbers.txt is not sorted: ["1 | 3","2 | 1","3 | 2"] | PASS (13177ms) |
