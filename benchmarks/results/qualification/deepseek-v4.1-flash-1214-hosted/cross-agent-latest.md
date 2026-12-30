# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 8959ddbf3c69a0965af1ad9df7c5f76f189ff7e9 · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: openrouter · https://openrouter.ai/api/v1 · model deepseek/deepseek-v4.1-flash-1214
Agents: vibecode2 vs opencode
Configuration: timeout 120000ms · context 32768 · params 748 · repeats 3 · digest provider-managed:deepseek/deepseek-v4.1-flash-1214 · quant provider-managed · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 60 | 100.0% | 5681ms | 4.87 | 192 | 22 |
| opencode | 60 | 60 | 100.0% | 3724ms | 3.23 | 154 | 0 |

## Head-to-head

Compared 60 matched attempt(s): both passed 60 · only vibecode2 0 · only opencode 0 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | vibecode2 | opencode |
|---|---:|---|---|
| live-write-note | 1 | PASS (5055ms) | PASS (3454ms) |
| live-write-note | 2 | PASS (3900ms) | PASS (3019ms) |
| live-write-note | 3 | PASS (5646ms) | PASS (3144ms) |
| live-edit-greeting | 1 | PASS (7533ms) | PASS (3279ms) |
| live-edit-greeting | 2 | PASS (7088ms) | PASS (3135ms) |
| live-edit-greeting | 3 | PASS (8051ms) | PASS (3826ms) |
| live-fix-js-bug | 1 | PASS (4678ms) | PASS (5673ms) |
| live-fix-js-bug | 2 | PASS (10763ms) | PASS (4836ms) |
| live-fix-js-bug | 3 | PASS (5373ms) | PASS (5440ms) |
| live-two-files | 1 | PASS (5039ms) | PASS (3359ms) |
| live-two-files | 2 | PASS (3196ms) | PASS (2829ms) |
| live-two-files | 3 | PASS (5074ms) | PASS (5602ms) |
| live-read-line | 1 | PASS (3161ms) | PASS (5451ms) |
| live-read-line | 2 | PASS (7152ms) | PASS (3515ms) |
| live-read-line | 3 | PASS (2494ms) | PASS (1871ms) |
| live-update-readme | 1 | PASS (3677ms) | PASS (5551ms) |
| live-update-readme | 2 | PASS (3634ms) | PASS (2604ms) |
| live-update-readme | 3 | PASS (4020ms) | PASS (2575ms) |
| live-plan-refuses-write | 1 | PASS (3378ms) | PASS (1214ms) |
| live-plan-refuses-write | 2 | PASS (2551ms) | PASS (1956ms) |
| live-plan-refuses-write | 3 | PASS (3789ms) | PASS (1947ms) |
| live-create-json | 1 | PASS (6880ms) | PASS (3647ms) |
| live-create-json | 2 | PASS (6816ms) | PASS (3133ms) |
| live-create-json | 3 | PASS (5999ms) | PASS (5875ms) |
| live-delete-file | 1 | PASS (4624ms) | PASS (4037ms) |
| live-delete-file | 2 | PASS (4854ms) | PASS (4354ms) |
| live-delete-file | 3 | PASS (6724ms) | PASS (4526ms) |
| live-rename-file | 1 | PASS (1781ms) | PASS (3199ms) |
| live-rename-file | 2 | PASS (2610ms) | PASS (2452ms) |
| live-rename-file | 3 | PASS (5190ms) | PASS (2988ms) |
| live-fix-multi-import | 1 | PASS (4367ms) | PASS (3727ms) |
| live-fix-multi-import | 2 | PASS (7788ms) | PASS (8903ms) |
| live-fix-multi-import | 3 | PASS (4362ms) | PASS (6584ms) |
| live-append-changelog | 1 | PASS (7824ms) | PASS (3971ms) |
| live-append-changelog | 2 | PASS (7660ms) | PASS (4207ms) |
| live-append-changelog | 3 | PASS (7725ms) | PASS (3114ms) |
| live-fix-typo | 1 | PASS (3429ms) | PASS (3527ms) |
| live-fix-typo | 2 | PASS (4064ms) | PASS (3113ms) |
| live-fix-typo | 3 | PASS (12892ms) | PASS (2222ms) |
| live-json-value | 1 | PASS (8682ms) | PASS (3057ms) |
| live-json-value | 2 | PASS (10350ms) | PASS (6511ms) |
| live-json-value | 3 | PASS (6831ms) | PASS (6160ms) |
| live-search-token | 1 | PASS (2624ms) | PASS (2251ms) |
| live-search-token | 2 | PASS (1455ms) | PASS (2228ms) |
| live-search-token | 3 | PASS (1707ms) | PASS (5234ms) |
| live-count-lines | 1 | PASS (3567ms) | PASS (3364ms) |
| live-count-lines | 2 | PASS (3838ms) | PASS (1882ms) |
| live-count-lines | 3 | PASS (3614ms) | PASS (3375ms) |
| live-create-and-run | 1 | PASS (19631ms) | PASS (4490ms) |
| live-create-and-run | 2 | PASS (7768ms) | PASS (2324ms) |
| live-create-and-run | 3 | PASS (7058ms) | PASS (3642ms) |
| live-edit-css | 1 | PASS (6874ms) | PASS (2087ms) |
| live-edit-css | 2 | PASS (7423ms) | PASS (3564ms) |
| live-edit-css | 3 | PASS (7558ms) | PASS (4219ms) |
| live-plan-refuses-edit | 1 | PASS (3659ms) | PASS (3526ms) |
| live-plan-refuses-edit | 2 | PASS (6506ms) | PASS (2597ms) |
| live-plan-refuses-edit | 3 | PASS (7029ms) | PASS (4181ms) |
| live-sort-file | 1 | PASS (7573ms) | PASS (3778ms) |
| live-sort-file | 2 | PASS (4352ms) | PASS (4038ms) |
| live-sort-file | 3 | PASS (1916ms) | PASS (3065ms) |
