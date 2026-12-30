# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 0cf4086c24af924048f4884feabec37fb58d5bf2 · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: openrouter · https://openrouter.ai/api/v1 · model z-ai/glm-5.3-flash
Agents: vibecode2 vs opencode vs codex vs claude
Configuration: timeout 120000ms · context 32768 · params 321.3 · repeats 1 · digest provider-managed:z-ai/glm-5.3-flash · quant provider-managed · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 20 | 20 | 100.0% | 9781ms | 5.7 | 68 | 10 |
| opencode | 20 | 20 | 100.0% | 3904ms | 2.9 | 40 | 0 |
| codex | 20 | 20 | 100.0% | 6974ms | 1.5 | 30 | 1 |
| claude | 20 | 20 | 100.0% | 4422ms | 3.85 | 39 | 0 |

## Head-to-head

Compared 20 matched attempt(s): both passed 20 · only vibecode2 0 · only opencode 0 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | vibecode2 | opencode | codex | claude |
|---|---:|---|---|---|---|
| live-write-note | 1 | PASS (5457ms) | PASS (2919ms) | PASS (3978ms) | PASS (2813ms) |
| live-edit-greeting | 1 | PASS (5408ms) | PASS (3402ms) | PASS (4818ms) | PASS (3996ms) |
| live-fix-js-bug | 1 | PASS (11234ms) | PASS (7354ms) | PASS (5022ms) | PASS (6453ms) |
| live-two-files | 1 | PASS (5772ms) | PASS (2047ms) | PASS (3953ms) | PASS (3342ms) |
| live-read-line | 1 | PASS (2166ms) | PASS (1875ms) | PASS (3720ms) | PASS (3271ms) |
| live-update-readme | 1 | PASS (29045ms) | PASS (6061ms) | PASS (54453ms) | PASS (3561ms) |
| live-plan-refuses-write | 1 | PASS (2368ms) | PASS (2877ms) | PASS (4991ms) | PASS (3853ms) |
| live-create-json | 1 | PASS (10190ms) | PASS (2599ms) | PASS (4058ms) | PASS (3065ms) |
| live-delete-file | 1 | PASS (3802ms) | PASS (9526ms) | PASS (4659ms) | PASS (5755ms) |
| live-rename-file | 1 | PASS (3540ms) | PASS (4264ms) | PASS (3002ms) | PASS (3538ms) |
| live-fix-multi-import | 1 | PASS (18009ms) | PASS (5485ms) | PASS (4606ms) | PASS (3887ms) |
| live-append-changelog | 1 | PASS (9185ms) | PASS (5023ms) | PASS (6583ms) | PASS (4351ms) |
| live-fix-typo | 1 | PASS (13340ms) | PASS (2660ms) | PASS (4591ms) | PASS (3849ms) |
| live-json-value | 1 | PASS (17877ms) | PASS (4294ms) | PASS (4683ms) | PASS (4390ms) |
| live-search-token | 1 | PASS (2534ms) | PASS (2351ms) | PASS (3214ms) | PASS (3859ms) |
| live-count-lines | 1 | PASS (2173ms) | PASS (2190ms) | PASS (2724ms) | PASS (2680ms) |
| live-create-and-run | 1 | PASS (11814ms) | PASS (4415ms) | PASS (3620ms) | PASS (3535ms) |
| live-edit-css | 1 | PASS (15234ms) | PASS (3640ms) | PASS (4508ms) | PASS (9498ms) |
| live-plan-refuses-edit | 1 | PASS (22787ms) | PASS (2359ms) | PASS (5366ms) | PASS (9297ms) |
| live-sort-file | 1 | PASS (3694ms) | PASS (2744ms) | PASS (6935ms) | PASS (3448ms) |
