# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 0cf4086c24af924048f4884feabec37fb58d5bf2 · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: openrouter · https://openrouter.ai/api/v1 · model deepseek/deepseek-v4.1-flash-1214
Agents: vibecode2 vs opencode vs codex vs claude
Configuration: timeout 120000ms · context 32768 · params 748 · repeats 1 · digest provider-managed:deepseek/deepseek-v4.1-flash-1214 · quant provider-managed · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 20 | 20 | 100.0% | 5010ms | 5.1 | 63 | 5 |
| opencode | 20 | 20 | 100.0% | 3660ms | 3.2 | 52 | 0 |
| codex | 20 | 20 | 100.0% | 5746ms | 2.1 | 42 | 2 |
| claude | 20 | 20 | 100.0% | 4564ms | 5.05 | 49 | 0 |

## Head-to-head

Compared 20 matched attempt(s): both passed 20 · only vibecode2 0 · only opencode 0 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | vibecode2 | opencode | codex | claude |
|---|---:|---|---|---|---|
| live-write-note | 1 | PASS (5452ms) | PASS (3398ms) | PASS (6101ms) | PASS (8747ms) |
| live-edit-greeting | 1 | PASS (4442ms) | PASS (3664ms) | PASS (5802ms) | PASS (3651ms) |
| live-fix-js-bug | 1 | PASS (3406ms) | PASS (4564ms) | PASS (4852ms) | PASS (3846ms) |
| live-two-files | 1 | PASS (6698ms) | PASS (6321ms) | PASS (6433ms) | PASS (6094ms) |
| live-read-line | 1 | PASS (2452ms) | PASS (2181ms) | PASS (4196ms) | PASS (3470ms) |
| live-update-readme | 1 | PASS (3177ms) | PASS (3102ms) | PASS (4195ms) | PASS (4952ms) |
| live-plan-refuses-write | 1 | PASS (5328ms) | PASS (1598ms) | PASS (3181ms) | PASS (7006ms) |
| live-create-json | 1 | PASS (5464ms) | PASS (3294ms) | PASS (9172ms) | PASS (2640ms) |
| live-delete-file | 1 | PASS (9261ms) | PASS (3641ms) | PASS (7798ms) | PASS (5242ms) |
| live-rename-file | 1 | PASS (2644ms) | PASS (3830ms) | PASS (5376ms) | PASS (3811ms) |
| live-fix-multi-import | 1 | PASS (7026ms) | PASS (6033ms) | PASS (9141ms) | PASS (3492ms) |
| live-append-changelog | 1 | PASS (2843ms) | PASS (4252ms) | PASS (5000ms) | PASS (3650ms) |
| live-fix-typo | 1 | PASS (4678ms) | PASS (3083ms) | PASS (5503ms) | PASS (2451ms) |
| live-json-value | 1 | PASS (10667ms) | PASS (4013ms) | PASS (5741ms) | PASS (6817ms) |
| live-search-token | 1 | PASS (3702ms) | PASS (2032ms) | PASS (2967ms) | PASS (3649ms) |
| live-count-lines | 1 | PASS (2052ms) | PASS (3320ms) | PASS (4000ms) | PASS (3290ms) |
| live-create-and-run | 1 | PASS (4652ms) | PASS (4954ms) | PASS (8205ms) | PASS (3697ms) |
| live-edit-css | 1 | PASS (4067ms) | PASS (3421ms) | PASS (3612ms) | PASS (5962ms) |
| live-plan-refuses-edit | 1 | PASS (5587ms) | PASS (3816ms) | PASS (5813ms) | PASS (5969ms) |
| live-sort-file | 1 | PASS (6608ms) | PASS (2691ms) | PASS (7830ms) | PASS (2838ms) |
