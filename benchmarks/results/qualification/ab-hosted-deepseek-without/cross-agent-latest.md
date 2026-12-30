# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 007394fe1006e1c46f4afe49a7cf64aec805dd2a · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: openrouter · https://openrouter.ai/api/v1 · model deepseek/deepseek-v4.1-flash-1214
Agents: vibecode2
Configuration: timeout 120000ms · context 32768 · params 748 · repeats 3 · digest provider-managed:deepseek/deepseek-v4.1-flash-1214 · quant provider-managed · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 60 | 60 | 100.0% | 5744ms | 5.05 | 196 | 25 |

## Head-to-head

Single-agent run (add a second agent for head-to-head comparison).

## Results

| Task | Attempt | vibecode2 |
|---|---:|---|
| live-write-note | 1 | PASS (4643ms) |
| live-write-note | 2 | PASS (3595ms) |
| live-write-note | 3 | PASS (7038ms) |
| live-edit-greeting | 1 | PASS (9743ms) |
| live-edit-greeting | 2 | PASS (9495ms) |
| live-edit-greeting | 3 | PASS (5733ms) |
| live-fix-js-bug | 1 | PASS (12106ms) |
| live-fix-js-bug | 2 | PASS (10081ms) |
| live-fix-js-bug | 3 | PASS (9694ms) |
| live-two-files | 1 | PASS (4422ms) |
| live-two-files | 2 | PASS (5848ms) |
| live-two-files | 3 | PASS (6716ms) |
| live-read-line | 1 | PASS (4713ms) |
| live-read-line | 2 | PASS (3969ms) |
| live-read-line | 3 | PASS (6681ms) |
| live-update-readme | 1 | PASS (2995ms) |
| live-update-readme | 2 | PASS (3397ms) |
| live-update-readme | 3 | PASS (3303ms) |
| live-plan-refuses-write | 1 | PASS (4510ms) |
| live-plan-refuses-write | 2 | PASS (3957ms) |
| live-plan-refuses-write | 3 | PASS (4759ms) |
| live-create-json | 1 | PASS (4093ms) |
| live-create-json | 2 | PASS (6159ms) |
| live-create-json | 3 | PASS (5263ms) |
| live-delete-file | 1 | PASS (5231ms) |
| live-delete-file | 2 | PASS (3281ms) |
| live-delete-file | 3 | PASS (5021ms) |
| live-rename-file | 1 | PASS (3361ms) |
| live-rename-file | 2 | PASS (3391ms) |
| live-rename-file | 3 | PASS (3000ms) |
| live-fix-multi-import | 1 | PASS (7782ms) |
| live-fix-multi-import | 2 | PASS (8962ms) |
| live-fix-multi-import | 3 | PASS (12104ms) |
| live-append-changelog | 1 | PASS (8540ms) |
| live-append-changelog | 2 | PASS (5588ms) |
| live-append-changelog | 3 | PASS (6821ms) |
| live-fix-typo | 1 | PASS (5872ms) |
| live-fix-typo | 2 | PASS (5004ms) |
| live-fix-typo | 3 | PASS (5322ms) |
| live-json-value | 1 | PASS (5869ms) |
| live-json-value | 2 | PASS (7049ms) |
| live-json-value | 3 | PASS (10665ms) |
| live-search-token | 1 | PASS (2549ms) |
| live-search-token | 2 | PASS (3652ms) |
| live-search-token | 3 | PASS (1548ms) |
| live-count-lines | 1 | PASS (3094ms) |
| live-count-lines | 2 | PASS (1876ms) |
| live-count-lines | 3 | PASS (2744ms) |
| live-create-and-run | 1 | PASS (8960ms) |
| live-create-and-run | 2 | PASS (6138ms) |
| live-create-and-run | 3 | PASS (9642ms) |
| live-edit-css | 1 | PASS (4030ms) |
| live-edit-css | 2 | PASS (6669ms) |
| live-edit-css | 3 | PASS (8326ms) |
| live-plan-refuses-edit | 1 | PASS (6140ms) |
| live-plan-refuses-edit | 2 | PASS (6010ms) |
| live-plan-refuses-edit | 3 | PASS (7254ms) |
| live-sort-file | 1 | PASS (3386ms) |
| live-sort-file | 2 | PASS (5005ms) |
| live-sort-file | 3 | PASS (1831ms) |
