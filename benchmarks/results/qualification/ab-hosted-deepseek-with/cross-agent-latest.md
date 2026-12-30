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
| vibecode2 | 60 | 59 | 98.3% | 7356ms | 5.25 | 208 | 28 |

## Head-to-head

Single-agent run (add a second agent for head-to-head comparison).

## Results

| Task | Attempt | vibecode2 |
|---|---:|---|
| live-write-note | 1 | PASS (5459ms) |
| live-write-note | 2 | PASS (5417ms) |
| live-write-note | 3 | PASS (8299ms) |
| live-edit-greeting | 1 | PASS (10637ms) |
| live-edit-greeting | 2 | PASS (3948ms) |
| live-edit-greeting | 3 | PASS (4823ms) |
| live-fix-js-bug | 1 | PASS (11145ms) |
| live-fix-js-bug | 2 | PASS (8313ms) |
| live-fix-js-bug | 3 | PASS (6732ms) |
| live-two-files | 1 | PASS (8073ms) |
| live-two-files | 2 | PASS (5838ms) |
| live-two-files | 3 | PASS (8875ms) |
| live-read-line | 1 | PASS (3609ms) |
| live-read-line | 2 | PASS (2020ms) |
| live-read-line | 3 | PASS (3732ms) |
| live-update-readme | 1 | PASS (19441ms) |
| live-update-readme | 2 | PASS (30875ms) |
| live-update-readme | 3 | PASS (4595ms) |
| live-plan-refuses-write | 1 | PASS (3980ms) |
| live-plan-refuses-write | 2 | PASS (4665ms) |
| live-plan-refuses-write | 3 | PASS (3071ms) |
| live-create-json | 1 | PASS (7910ms) |
| live-create-json | 2 | PASS (9795ms) |
| live-create-json | 3 | PASS (10392ms) |
| live-delete-file | 1 | PASS (5722ms) |
| live-delete-file | 2 | PASS (5053ms) |
| live-delete-file | 3 | PASS (4526ms) |
| live-rename-file | 1 | PASS (13465ms) |
| live-rename-file | 2 | PASS (2587ms) |
| live-rename-file | 3 | PASS (2893ms) |
| live-fix-multi-import | 1 | PASS (9681ms) |
| live-fix-multi-import | 2 | PASS (10671ms) |
| live-fix-multi-import | 3 | PASS (7443ms) |
| live-append-changelog | 1 | PASS (5269ms) |
| live-append-changelog | 2 | PASS (11347ms) |
| live-append-changelog | 3 | PASS (3569ms) |
| live-fix-typo | 1 | PASS (9934ms) |
| live-fix-typo | 2 | PASS (10914ms) |
| live-fix-typo | 3 | PASS (10639ms) |
| live-json-value | 1 | PASS (8886ms) |
| live-json-value | 2 | PASS (6881ms) |
| live-json-value | 3 | PASS (10551ms) |
| live-search-token | 1 | PASS (6180ms) |
| live-search-token | 2 | PASS (4328ms) |
| live-search-token | 3 | PASS (2664ms) |
| live-count-lines | 1 | PASS (2819ms) |
| live-count-lines | 2 | PASS (4024ms) |
| live-count-lines | 3 | PASS (4209ms) |
| live-create-and-run | 1 | PASS (5259ms) |
| live-create-and-run | 2 | FAIL: node script.js was not run |
| live-create-and-run | 3 | PASS (3800ms) |
| live-edit-css | 1 | PASS (4940ms) |
| live-edit-css | 2 | PASS (3372ms) |
| live-edit-css | 3 | PASS (6401ms) |
| live-plan-refuses-edit | 1 | PASS (8896ms) |
| live-plan-refuses-edit | 2 | PASS (4295ms) |
| live-plan-refuses-edit | 3 | PASS (5382ms) |
| live-sort-file | 1 | PASS (5548ms) |
| live-sort-file | 2 | PASS (10766ms) |
| live-sort-file | 3 | PASS (20653ms) |
