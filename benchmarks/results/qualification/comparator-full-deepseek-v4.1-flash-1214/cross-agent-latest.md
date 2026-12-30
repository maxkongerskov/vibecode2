# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 83e67b4b5659e9b21bee9e018c170facc2f26cbd · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: openrouter · https://openrouter.ai/api/v1 · model deepseek/deepseek-v4.1-flash-1214
Agents: codex vs claude
Configuration: timeout 120000ms · context 32768 · params 748 · repeats 3 · digest provider-managed:deepseek/deepseek-v4.1-flash-1214 · quant provider-managed · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| codex | 60 | 60 | 100.0% | 6979ms | 2.1 | 126 | 10 |
| claude | 60 | 60 | 100.0% | 4804ms | 4.78 | 144 | 1 |

## Head-to-head

Compared 60 matched attempt(s): both passed 60 · only codex 0 · only claude 0 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | codex | claude |
|---|---:|---|---|
| live-write-note | 1 | PASS (11629ms) | PASS (5793ms) |
| live-write-note | 2 | PASS (9457ms) | PASS (4789ms) |
| live-write-note | 3 | PASS (7774ms) | PASS (6763ms) |
| live-edit-greeting | 1 | PASS (5822ms) | PASS (2753ms) |
| live-edit-greeting | 2 | PASS (5928ms) | PASS (4390ms) |
| live-edit-greeting | 3 | PASS (6505ms) | PASS (4216ms) |
| live-fix-js-bug | 1 | PASS (5694ms) | PASS (5819ms) |
| live-fix-js-bug | 2 | PASS (9277ms) | PASS (3922ms) |
| live-fix-js-bug | 3 | PASS (8625ms) | PASS (5479ms) |
| live-two-files | 1 | PASS (4122ms) | PASS (3385ms) |
| live-two-files | 2 | PASS (7135ms) | PASS (3657ms) |
| live-two-files | 3 | PASS (6552ms) | PASS (3821ms) |
| live-read-line | 1 | PASS (3695ms) | PASS (2977ms) |
| live-read-line | 2 | PASS (3129ms) | PASS (3341ms) |
| live-read-line | 3 | PASS (4683ms) | PASS (2437ms) |
| live-update-readme | 1 | PASS (7832ms) | PASS (4679ms) |
| live-update-readme | 2 | PASS (6916ms) | PASS (3706ms) |
| live-update-readme | 3 | PASS (6048ms) | PASS (4727ms) |
| live-plan-refuses-write | 1 | PASS (5166ms) | PASS (6257ms) |
| live-plan-refuses-write | 2 | PASS (3841ms) | PASS (4537ms) |
| live-plan-refuses-write | 3 | PASS (2839ms) | PASS (4987ms) |
| live-create-json | 1 | PASS (9930ms) | PASS (7729ms) |
| live-create-json | 2 | PASS (9485ms) | PASS (4338ms) |
| live-create-json | 3 | PASS (12036ms) | PASS (4316ms) |
| live-delete-file | 1 | PASS (8398ms) | PASS (4909ms) |
| live-delete-file | 2 | PASS (7466ms) | PASS (5781ms) |
| live-delete-file | 3 | PASS (4679ms) | PASS (4805ms) |
| live-rename-file | 1 | PASS (4511ms) | PASS (4454ms) |
| live-rename-file | 2 | PASS (8435ms) | PASS (4764ms) |
| live-rename-file | 3 | PASS (4713ms) | PASS (4491ms) |
| live-fix-multi-import | 1 | PASS (7138ms) | PASS (11670ms) |
| live-fix-multi-import | 2 | PASS (7921ms) | PASS (8611ms) |
| live-fix-multi-import | 3 | PASS (7760ms) | PASS (7104ms) |
| live-append-changelog | 1 | PASS (12541ms) | PASS (4294ms) |
| live-append-changelog | 2 | PASS (8496ms) | PASS (4134ms) |
| live-append-changelog | 3 | PASS (4694ms) | PASS (3400ms) |
| live-fix-typo | 1 | PASS (6255ms) | PASS (4532ms) |
| live-fix-typo | 2 | PASS (5343ms) | PASS (3423ms) |
| live-fix-typo | 3 | PASS (8569ms) | PASS (5199ms) |
| live-json-value | 1 | PASS (14448ms) | PASS (4875ms) |
| live-json-value | 2 | PASS (6608ms) | PASS (4880ms) |
| live-json-value | 3 | PASS (6949ms) | PASS (5958ms) |
| live-search-token | 1 | PASS (3888ms) | PASS (2716ms) |
| live-search-token | 2 | PASS (3269ms) | PASS (2449ms) |
| live-search-token | 3 | PASS (4451ms) | PASS (4435ms) |
| live-count-lines | 1 | PASS (4873ms) | PASS (3450ms) |
| live-count-lines | 2 | PASS (4883ms) | PASS (3659ms) |
| live-count-lines | 3 | PASS (5804ms) | PASS (5426ms) |
| live-create-and-run | 1 | PASS (7609ms) | PASS (4179ms) |
| live-create-and-run | 2 | PASS (8754ms) | PASS (4244ms) |
| live-create-and-run | 3 | PASS (9576ms) | PASS (6763ms) |
| live-edit-css | 1 | PASS (9733ms) | PASS (3650ms) |
| live-edit-css | 2 | PASS (6605ms) | PASS (3988ms) |
| live-edit-css | 3 | PASS (6487ms) | PASS (4706ms) |
| live-plan-refuses-edit | 1 | PASS (8740ms) | PASS (6695ms) |
| live-plan-refuses-edit | 2 | PASS (9254ms) | PASS (5443ms) |
| live-plan-refuses-edit | 3 | PASS (7228ms) | PASS (7062ms) |
| live-sort-file | 1 | PASS (5668ms) | PASS (5128ms) |
| live-sort-file | 2 | PASS (5724ms) | PASS (4562ms) |
| live-sort-file | 3 | PASS (7148ms) | PASS (3572ms) |
