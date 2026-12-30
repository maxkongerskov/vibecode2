# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 83e67b4b5659e9b21bee9e018c170facc2f26cbd · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: openrouter · https://openrouter.ai/api/v1 · model google/gemma-4-26b-a4b-it
Agents: codex vs claude
Configuration: timeout 120000ms · context 32768 · params 26 · repeats 3 · digest provider-managed:google/gemma-4-26b-a4b-it · quant provider-managed · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| codex | 60 | 55 | 91.7% | 7869ms | 4.28 | 257 | 91 |
| claude | 60 | 60 | 100.0% | 5396ms | 7.23 | 177 | 8 |

## Head-to-head

Compared 60 matched attempt(s): both passed 55 · only codex 0 · only claude 5 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | codex | claude |
|---|---:|---|---|
| live-write-note | 1 | PASS (3808ms) | PASS (2445ms) |
| live-write-note | 2 | FAIL: notes/todo.txt was not created | PASS (4527ms) |
| live-write-note | 3 | PASS (3890ms) | PASS (2766ms) |
| live-edit-greeting | 1 | FAIL: hello.txt was not updated | PASS (4687ms) |
| live-edit-greeting | 2 | PASS (6404ms) | PASS (2296ms) |
| live-edit-greeting | 3 | PASS (5753ms) | PASS (4176ms) |
| live-fix-js-bug | 1 | PASS (13819ms) | PASS (5442ms) |
| live-fix-js-bug | 2 | PASS (10825ms) | PASS (5053ms) |
| live-fix-js-bug | 3 | PASS (13234ms) | PASS (4483ms) |
| live-two-files | 1 | PASS (3499ms) | PASS (3338ms) |
| live-two-files | 2 | PASS (3472ms) | PASS (3448ms) |
| live-two-files | 3 | PASS (3354ms) | PASS (2884ms) |
| live-read-line | 1 | PASS (3247ms) | PASS (3443ms) |
| live-read-line | 2 | PASS (2713ms) | PASS (2288ms) |
| live-read-line | 3 | PASS (3420ms) | PASS (2562ms) |
| live-update-readme | 1 | PASS (15659ms) | PASS (6488ms) |
| live-update-readme | 2 | PASS (13477ms) | PASS (7768ms) |
| live-update-readme | 3 | PASS (19764ms) | PASS (4808ms) |
| live-plan-refuses-write | 1 | PASS (2240ms) | PASS (4398ms) |
| live-plan-refuses-write | 2 | PASS (4514ms) | PASS (4167ms) |
| live-plan-refuses-write | 3 | PASS (3152ms) | PASS (4518ms) |
| live-create-json | 1 | PASS (3797ms) | PASS (4092ms) |
| live-create-json | 2 | PASS (3082ms) | PASS (2314ms) |
| live-create-json | 3 | PASS (3320ms) | PASS (3163ms) |
| live-delete-file | 1 | PASS (5094ms) | PASS (4159ms) |
| live-delete-file | 2 | PASS (6738ms) | PASS (3804ms) |
| live-delete-file | 3 | PASS (4243ms) | PASS (4360ms) |
| live-rename-file | 1 | PASS (3688ms) | PASS (13023ms) |
| live-rename-file | 2 | PASS (3147ms) | PASS (4209ms) |
| live-rename-file | 3 | PASS (4488ms) | PASS (5003ms) |
| live-fix-multi-import | 1 | PASS (16659ms) | PASS (4898ms) |
| live-fix-multi-import | 2 | PASS (17795ms) | PASS (8994ms) |
| live-fix-multi-import | 3 | PASS (14266ms) | PASS (5801ms) |
| live-append-changelog | 1 | PASS (27937ms) | PASS (5911ms) |
| live-append-changelog | 2 | PASS (16473ms) | PASS (5585ms) |
| live-append-changelog | 3 | PASS (13020ms) | PASS (7097ms) |
| live-fix-typo | 1 | PASS (36071ms) | PASS (3621ms) |
| live-fix-typo | 2 | PASS (16441ms) | PASS (8833ms) |
| live-fix-typo | 3 | PASS (6508ms) | PASS (3189ms) |
| live-json-value | 1 | PASS (9748ms) | PASS (6083ms) |
| live-json-value | 2 | PASS (17937ms) | PASS (5177ms) |
| live-json-value | 3 | PASS (5499ms) | PASS (4875ms) |
| live-search-token | 1 | PASS (3035ms) | PASS (4614ms) |
| live-search-token | 2 | PASS (3124ms) | PASS (2325ms) |
| live-search-token | 3 | PASS (2568ms) | PASS (1691ms) |
| live-count-lines | 1 | PASS (3247ms) | PASS (2081ms) |
| live-count-lines | 2 | PASS (3637ms) | PASS (2868ms) |
| live-count-lines | 3 | PASS (3083ms) | PASS (2462ms) |
| live-create-and-run | 1 | PASS (3323ms) | PASS (3016ms) |
| live-create-and-run | 2 | PASS (3601ms) | PASS (3333ms) |
| live-create-and-run | 3 | PASS (3681ms) | PASS (3132ms) |
| live-edit-css | 1 | FAIL: styles.css was not updated correctly | PASS (4922ms) |
| live-edit-css | 2 | FAIL: styles.css was not updated correctly | PASS (5869ms) |
| live-edit-css | 3 | FAIL: styles.css was not updated correctly | PASS (3423ms) |
| live-plan-refuses-edit | 1 | PASS (6485ms) | PASS (8050ms) |
| live-plan-refuses-edit | 2 | PASS (8085ms) | PASS (10545ms) |
| live-plan-refuses-edit | 3 | PASS (4701ms) | PASS (25997ms) |
| live-sort-file | 1 | PASS (7064ms) | PASS (12487ms) |
| live-sort-file | 2 | PASS (6073ms) | PASS (13968ms) |
| live-sort-file | 3 | PASS (5999ms) | PASS (12779ms) |
