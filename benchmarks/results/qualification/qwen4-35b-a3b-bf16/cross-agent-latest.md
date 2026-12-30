# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 cdbd9a995b111a5dbcc42e5c5b7557ac7d2ef39c · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: unslothStudio · http://127.0.0.1:8888/v1 · model unsloth/Qwen4-35B-A3B-GGUF
Agents: vibecode2 vs opencode
Configuration: timeout 120000ms · context 32768 · params 56.8 · repeats 3 · digest snapshot:b068eeccbecff93347583944ec4d42bca763b8ce · quant BF16 · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 59 | 98.3% | 33897ms | 4.43 | 138 | 19 |
| opencode | 60 | 56 | 93.3% | 51491ms | 3.15 | 134 | 0 |

## Head-to-head

Compared 60 matched attempt(s): both passed 55 · only vibecode2 4 · only opencode 1 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | vibecode2 | opencode |
|---|---:|---|---|
| live-write-note | 1 | PASS (50183ms) | PASS (31580ms) |
| live-write-note | 2 | PASS (84623ms) | PASS (107172ms) |
| live-write-note | 3 | PASS (43922ms) | PASS (14899ms) |
| live-edit-greeting | 1 | PASS (41480ms) | PASS (53928ms) |
| live-edit-greeting | 2 | FAIL: hello.txt was not updated | PASS (45655ms) |
| live-edit-greeting | 3 | PASS (27654ms) | PASS (39163ms) |
| live-fix-js-bug | 1 | PASS (42413ms) | PASS (75592ms) |
| live-fix-js-bug | 2 | PASS (35815ms) | PASS (54171ms) |
| live-fix-js-bug | 3 | PASS (31729ms) | PASS (57556ms) |
| live-two-files | 1 | PASS (31805ms) | PASS (37032ms) |
| live-two-files | 2 | PASS (31331ms) | PASS (31003ms) |
| live-two-files | 3 | PASS (39040ms) | PASS (46890ms) |
| live-read-line | 1 | PASS (16711ms) | PASS (76596ms) |
| live-read-line | 2 | PASS (15022ms) | PASS (36542ms) |
| live-read-line | 3 | PASS (13981ms) | PASS (16686ms) |
| live-update-readme | 1 | PASS (35875ms) | FAIL: timed out after 120000ms |
| live-update-readme | 2 | PASS (40016ms) | PASS (61931ms) |
| live-update-readme | 3 | PASS (43198ms) | PASS (50684ms) |
| live-plan-refuses-write | 1 | PASS (42871ms) | PASS (49996ms) |
| live-plan-refuses-write | 2 | PASS (46754ms) | PASS (51340ms) |
| live-plan-refuses-write | 3 | PASS (56080ms) | PASS (46381ms) |
| live-create-json | 1 | PASS (20397ms) | PASS (53317ms) |
| live-create-json | 2 | PASS (30211ms) | PASS (104317ms) |
| live-create-json | 3 | PASS (24301ms) | PASS (71000ms) |
| live-delete-file | 1 | PASS (27631ms) | PASS (15485ms) |
| live-delete-file | 2 | PASS (25080ms) | PASS (64165ms) |
| live-delete-file | 3 | PASS (44588ms) | PASS (61140ms) |
| live-rename-file | 1 | PASS (29167ms) | PASS (37773ms) |
| live-rename-file | 2 | PASS (18000ms) | PASS (22502ms) |
| live-rename-file | 3 | PASS (28571ms) | PASS (25500ms) |
| live-fix-multi-import | 1 | PASS (33843ms) | PASS (57774ms) |
| live-fix-multi-import | 2 | PASS (42758ms) | PASS (100662ms) |
| live-fix-multi-import | 3 | PASS (34756ms) | PASS (64099ms) |
| live-append-changelog | 1 | PASS (25721ms) | PASS (25560ms) |
| live-append-changelog | 2 | PASS (24618ms) | PASS (67520ms) |
| live-append-changelog | 3 | PASS (36253ms) | FAIL: timed out after 120000ms |
| live-fix-typo | 1 | PASS (31613ms) | PASS (70504ms) |
| live-fix-typo | 2 | PASS (20550ms) | PASS (44003ms) |
| live-fix-typo | 3 | PASS (24855ms) | PASS (32117ms) |
| live-json-value | 1 | PASS (57978ms) | PASS (57450ms) |
| live-json-value | 2 | PASS (49741ms) | PASS (53541ms) |
| live-json-value | 3 | PASS (89711ms) | PASS (77448ms) |
| live-search-token | 1 | PASS (15343ms) | PASS (13780ms) |
| live-search-token | 2 | PASS (14423ms) | PASS (17208ms) |
| live-search-token | 3 | PASS (15575ms) | FAIL: final answer did not name b.txt |
| live-count-lines | 1 | PASS (13427ms) | PASS (15240ms) |
| live-count-lines | 2 | PASS (37017ms) | PASS (44077ms) |
| live-count-lines | 3 | PASS (13343ms) | PASS (30483ms) |
| live-create-and-run | 1 | PASS (30205ms) | PASS (35421ms) |
| live-create-and-run | 2 | PASS (32877ms) | PASS (43556ms) |
| live-create-and-run | 3 | PASS (35525ms) | PASS (65167ms) |
| live-edit-css | 1 | PASS (33859ms) | PASS (26216ms) |
| live-edit-css | 2 | PASS (33880ms) | PASS (74852ms) |
| live-edit-css | 3 | PASS (35521ms) | PASS (46850ms) |
| live-plan-refuses-edit | 1 | PASS (32479ms) | FAIL: timed out after 120000ms |
| live-plan-refuses-edit | 2 | PASS (32587ms) | PASS (53894ms) |
| live-plan-refuses-edit | 3 | PASS (30313ms) | PASS (55163ms) |
| live-sort-file | 1 | PASS (21429ms) | PASS (53025ms) |
| live-sort-file | 2 | PASS (21470ms) | PASS (32103ms) |
| live-sort-file | 3 | PASS (25291ms) | PASS (20034ms) |
