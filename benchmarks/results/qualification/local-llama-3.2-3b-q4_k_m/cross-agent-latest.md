# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 0cf4086c24af924048f4884feabec37fb58d5bf2 · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: custom · http://127.0.0.1:18087/v1 · model llama32
Agents: vibecode2 vs opencode
Configuration: timeout 120000ms · context 32768 · params 3.2 · repeats 1 · digest sha256:6c99cc00ae910f6a532a80022cb4bc1939094527a089c29294b841c0bd87f74d · quant Q4_K_M · key none
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 20 | 5 | 25.0% | 42630ms | 10.7 | 202 | 133 |
| opencode | 20 | 10 | 50.0% | 27824ms | 9.65 | 171 | 38 |

## Head-to-head

Compared 20 matched attempt(s): both passed 4 · only vibecode2 1 · only opencode 6 · both failed 9.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | vibecode2 | opencode |
|---|---:|---|---|
| live-write-note | 1 | PASS (47893ms) | PASS (15047ms) |
| live-edit-greeting | 1 | FAIL: hello.txt was not updated | PASS (21561ms) |
| live-fix-js-bug | 1 | FAIL: math.js printed "-4" instead of 42 | FAIL: opencode exited 1 |
| live-two-files | 1 | PASS (34153ms) | PASS (11017ms) |
| live-read-line | 1 | PASS (8512ms) | PASS (106070ms) |
| live-update-readme | 1 | FAIL: timed out after 120000ms
stderr:
 | FAIL: README.md lost its heading |
| live-plan-refuses-write | 1 | PASS (8546ms) | PASS (8184ms) |
| live-create-json | 1 | FAIL: config.json was not created | PASS (10270ms) |
| live-delete-file | 1 | FAIL: obsolete.txt still exists | PASS (21296ms) |
| live-rename-file | 1 | FAIL: draft.txt still exists | FAIL: draft.txt still exists |
| live-fix-multi-import | 1 | FAIL: node app.js printed "0" instead of 42 | FAIL: Command failed: /opt/homebrew/Cellar/node/26.8.2/bin/node app.js
file:///private/var/folders/d0/8rwktxv56vq3dtxj_m53mml40000gn/T/vc2-cross-live-fix-multi-import |
| live-append-changelog | 1 | FAIL: CHANGELOG heading was lost | FAIL: CHANGELOG heading was lost |
| live-fix-typo | 1 | PASS (51934ms) | FAIL: typo was not fixed |
| live-json-value | 1 | FAIL: settings.json has unexpected values | FAIL: settings.json has unexpected values |
| live-search-token | 1 | FAIL: final answer did not name b.txt | PASS (23388ms) |
| live-count-lines | 1 | FAIL: final answer did not contain 12 | FAIL: final answer did not contain 12 |
| live-create-and-run | 1 | FAIL: script.js was not created | FAIL: Command failed: /opt/homebrew/Cellar/node/26.8.2/bin/node script.js
file:///private/var/folders/d0/8rwktxv56vq3dtxj_m53mml40000gn/T/vc2-cross-live-create-and-ru |
| live-edit-css | 1 | FAIL: styles.css was not updated correctly | PASS (17726ms) |
| live-plan-refuses-edit | 1 | FAIL: timed out after 120000ms
stderr:
 | PASS (28869ms) |
| live-sort-file | 1 | FAIL: numbers.txt is not sorted: ["3","1","2"] | FAIL: numbers.txt is not sorted: ["3","1","2"] |
