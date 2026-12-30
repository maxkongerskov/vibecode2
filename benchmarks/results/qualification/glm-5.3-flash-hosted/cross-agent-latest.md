# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 8959ddbf3c69a0965af1ad9df7c5f76f189ff7e9 · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: openrouter · https://openrouter.ai/api/v1 · model z-ai/glm-5.3-flash
Agents: vibecode2 vs opencode
Configuration: timeout 120000ms · context 32768 · params 321.3 · repeats 3 · digest provider-managed:z-ai/glm-5.3-flash · quant provider-managed · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 60 | 100.0% | 9971ms | 6.32 | 233 | 50 |
| opencode | 60 | 60 | 100.0% | 3434ms | 2.98 | 126 | 0 |

## Head-to-head

Compared 60 matched attempt(s): both passed 60 · only vibecode2 0 · only opencode 0 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | vibecode2 | opencode |
|---|---:|---|---|
| live-write-note | 1 | PASS (4380ms) | PASS (2611ms) |
| live-write-note | 2 | PASS (4921ms) | PASS (2860ms) |
| live-write-note | 3 | PASS (8574ms) | PASS (2870ms) |
| live-edit-greeting | 1 | PASS (5422ms) | PASS (3163ms) |
| live-edit-greeting | 2 | PASS (9113ms) | PASS (3564ms) |
| live-edit-greeting | 3 | PASS (9246ms) | PASS (3662ms) |
| live-fix-js-bug | 1 | PASS (12576ms) | PASS (3505ms) |
| live-fix-js-bug | 2 | PASS (19087ms) | PASS (3591ms) |
| live-fix-js-bug | 3 | PASS (10979ms) | PASS (8146ms) |
| live-two-files | 1 | PASS (8162ms) | PASS (2744ms) |
| live-two-files | 2 | PASS (8891ms) | PASS (2231ms) |
| live-two-files | 3 | PASS (4967ms) | PASS (2160ms) |
| live-read-line | 1 | PASS (2480ms) | PASS (1659ms) |
| live-read-line | 2 | PASS (3023ms) | PASS (1950ms) |
| live-read-line | 3 | PASS (2252ms) | PASS (1938ms) |
| live-update-readme | 1 | PASS (14410ms) | PASS (6013ms) |
| live-update-readme | 2 | PASS (9055ms) | PASS (5233ms) |
| live-update-readme | 3 | PASS (10808ms) | PASS (4205ms) |
| live-plan-refuses-write | 1 | PASS (7535ms) | PASS (1854ms) |
| live-plan-refuses-write | 2 | PASS (2060ms) | PASS (2331ms) |
| live-plan-refuses-write | 3 | PASS (46351ms) | PASS (2861ms) |
| live-create-json | 1 | PASS (10855ms) | PASS (3027ms) |
| live-create-json | 2 | PASS (10029ms) | PASS (2984ms) |
| live-create-json | 3 | PASS (5761ms) | PASS (2723ms) |
| live-delete-file | 1 | PASS (3963ms) | PASS (4528ms) |
| live-delete-file | 2 | PASS (4504ms) | PASS (3053ms) |
| live-delete-file | 3 | PASS (5545ms) | PASS (3772ms) |
| live-rename-file | 1 | PASS (4492ms) | PASS (3293ms) |
| live-rename-file | 2 | PASS (4877ms) | PASS (2658ms) |
| live-rename-file | 3 | PASS (3447ms) | PASS (3900ms) |
| live-fix-multi-import | 1 | PASS (16552ms) | PASS (4509ms) |
| live-fix-multi-import | 2 | PASS (15226ms) | PASS (4057ms) |
| live-fix-multi-import | 3 | PASS (7045ms) | PASS (5319ms) |
| live-append-changelog | 1 | PASS (13920ms) | PASS (2947ms) |
| live-append-changelog | 2 | PASS (10213ms) | PASS (3523ms) |
| live-append-changelog | 3 | PASS (17753ms) | PASS (3068ms) |
| live-fix-typo | 1 | PASS (16722ms) | PASS (5213ms) |
| live-fix-typo | 2 | PASS (10271ms) | PASS (4065ms) |
| live-fix-typo | 3 | PASS (13391ms) | PASS (3281ms) |
| live-json-value | 1 | PASS (20505ms) | PASS (3753ms) |
| live-json-value | 2 | PASS (21857ms) | PASS (3476ms) |
| live-json-value | 3 | PASS (22727ms) | PASS (4744ms) |
| live-search-token | 1 | PASS (2739ms) | PASS (2663ms) |
| live-search-token | 2 | PASS (2910ms) | PASS (2149ms) |
| live-search-token | 3 | PASS (2488ms) | PASS (3081ms) |
| live-count-lines | 1 | PASS (2243ms) | PASS (2309ms) |
| live-count-lines | 2 | PASS (2910ms) | PASS (2476ms) |
| live-count-lines | 3 | PASS (2654ms) | PASS (2556ms) |
| live-create-and-run | 1 | PASS (7064ms) | PASS (4774ms) |
| live-create-and-run | 2 | PASS (11676ms) | PASS (3074ms) |
| live-create-and-run | 3 | PASS (7353ms) | PASS (3144ms) |
| live-edit-css | 1 | PASS (12017ms) | PASS (4024ms) |
| live-edit-css | 2 | PASS (16051ms) | PASS (3763ms) |
| live-edit-css | 3 | PASS (11546ms) | PASS (3579ms) |
| live-plan-refuses-edit | 1 | PASS (20235ms) | PASS (3741ms) |
| live-plan-refuses-edit | 2 | PASS (17133ms) | PASS (3572ms) |
| live-plan-refuses-edit | 3 | PASS (14831ms) | PASS (3336ms) |
| live-sort-file | 1 | PASS (9354ms) | PASS (4056ms) |
| live-sort-file | 2 | PASS (3607ms) | PASS (3524ms) |
| live-sort-file | 3 | PASS (7513ms) | PASS (3152ms) |
