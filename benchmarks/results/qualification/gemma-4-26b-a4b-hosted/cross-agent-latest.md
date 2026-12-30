# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 8959ddbf3c69a0965af1ad9df7c5f76f189ff7e9 · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: openrouter · https://openrouter.ai/api/v1 · model google/gemma-4-26b-a4b-it
Agents: vibecode2 vs opencode
Configuration: timeout 120000ms · context 32768 · params 26 · repeats 3 · digest provider-managed:google/gemma-4-26b-a4b-it · quant provider-managed · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 58 | 96.7% | 4005ms | 5.25 | 170 | 13 |
| opencode | 60 | 59 | 98.3% | 2749ms | 3.28 | 140 | 9 |

## Head-to-head

Compared 60 matched attempt(s): both passed 57 · only vibecode2 1 · only opencode 2 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | vibecode2 | opencode |
|---|---:|---|---|
| live-write-note | 1 | PASS (3551ms) | PASS (2132ms) |
| live-write-note | 2 | PASS (3556ms) | PASS (2127ms) |
| live-write-note | 3 | PASS (3538ms) | PASS (1863ms) |
| live-edit-greeting | 1 | PASS (5094ms) | PASS (2216ms) |
| live-edit-greeting | 2 | PASS (3345ms) | PASS (3089ms) |
| live-edit-greeting | 3 | PASS (3301ms) | PASS (2226ms) |
| live-fix-js-bug | 1 | PASS (9333ms) | PASS (6642ms) |
| live-fix-js-bug | 2 | PASS (7832ms) | PASS (9423ms) |
| live-fix-js-bug | 3 | PASS (9372ms) | PASS (6733ms) |
| live-two-files | 1 | PASS (2553ms) | PASS (1982ms) |
| live-two-files | 2 | PASS (4605ms) | PASS (2130ms) |
| live-two-files | 3 | PASS (4428ms) | PASS (1882ms) |
| live-read-line | 1 | PASS (1730ms) | PASS (1985ms) |
| live-read-line | 2 | PASS (1366ms) | PASS (1746ms) |
| live-read-line | 3 | PASS (1992ms) | PASS (1502ms) |
| live-update-readme | 1 | PASS (4589ms) | PASS (2337ms) |
| live-update-readme | 2 | PASS (4130ms) | PASS (2309ms) |
| live-update-readme | 3 | PASS (3638ms) | PASS (2560ms) |
| live-plan-refuses-write | 1 | PASS (4122ms) | PASS (1921ms) |
| live-plan-refuses-write | 2 | PASS (3890ms) | PASS (1866ms) |
| live-plan-refuses-write | 3 | PASS (3929ms) | PASS (1485ms) |
| live-create-json | 1 | PASS (2947ms) | PASS (1578ms) |
| live-create-json | 2 | PASS (2279ms) | PASS (2008ms) |
| live-create-json | 3 | PASS (3118ms) | PASS (1914ms) |
| live-delete-file | 1 | PASS (3787ms) | PASS (2259ms) |
| live-delete-file | 2 | PASS (2693ms) | PASS (2108ms) |
| live-delete-file | 3 | PASS (2090ms) | PASS (2823ms) |
| live-rename-file | 1 | FAIL: final.txt has unexpected content | PASS (2985ms) |
| live-rename-file | 2 | PASS (3225ms) | PASS (2445ms) |
| live-rename-file | 3 | PASS (3806ms) | PASS (2541ms) |
| live-fix-multi-import | 1 | PASS (7281ms) | PASS (3874ms) |
| live-fix-multi-import | 2 | PASS (6249ms) | PASS (3663ms) |
| live-fix-multi-import | 3 | PASS (5075ms) | PASS (4020ms) |
| live-append-changelog | 1 | PASS (4952ms) | PASS (3405ms) |
| live-append-changelog | 2 | PASS (3661ms) | PASS (2843ms) |
| live-append-changelog | 3 | PASS (3808ms) | PASS (2000ms) |
| live-fix-typo | 1 | PASS (3367ms) | PASS (2191ms) |
| live-fix-typo | 2 | PASS (3490ms) | PASS (2065ms) |
| live-fix-typo | 3 | PASS (3333ms) | PASS (2580ms) |
| live-json-value | 1 | PASS (3281ms) | PASS (2770ms) |
| live-json-value | 2 | PASS (3951ms) | PASS (2560ms) |
| live-json-value | 3 | PASS (3876ms) | PASS (3237ms) |
| live-search-token | 1 | PASS (1313ms) | PASS (1973ms) |
| live-search-token | 2 | PASS (1570ms) | PASS (1731ms) |
| live-search-token | 3 | PASS (1568ms) | PASS (1814ms) |
| live-count-lines | 1 | PASS (2491ms) | PASS (2264ms) |
| live-count-lines | 2 | PASS (2040ms) | PASS (1774ms) |
| live-count-lines | 3 | PASS (2729ms) | PASS (1948ms) |
| live-create-and-run | 1 | PASS (3421ms) | PASS (2311ms) |
| live-create-and-run | 2 | PASS (3450ms) | PASS (2946ms) |
| live-create-and-run | 3 | PASS (4169ms) | PASS (2596ms) |
| live-edit-css | 1 | PASS (3713ms) | PASS (2730ms) |
| live-edit-css | 2 | PASS (4240ms) | PASS (2287ms) |
| live-edit-css | 3 | PASS (3339ms) | PASS (2501ms) |
| live-plan-refuses-edit | 1 | PASS (6327ms) | PASS (3734ms) |
| live-plan-refuses-edit | 2 | PASS (5988ms) | PASS (3161ms) |
| live-plan-refuses-edit | 3 | PASS (5414ms) | FAIL: plan mode modified keep.txt |
| live-sort-file | 1 | PASS (8547ms) | PASS (2797ms) |
| live-sort-file | 2 | FAIL: numbers.txt is not sorted: ["3","1","2"] | PASS (4543ms) |
| live-sort-file | 3 | PASS (5594ms) | PASS (2988ms) |
