# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 007394fe1006e1c46f4afe49a7cf64aec805dd2a · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: unslothStudio · http://127.0.0.1:8888/v1 · model unsloth/DeepSeek-V4.1-Flash-1214-GGUF
Agents: vibecode2 vs opencode
Configuration: timeout 600000ms · context 32768 · params 748 · repeats 1 · digest snapshot:d84dcdef7b153330554f89c54070152486b12b8f · quant UD-Q2_K_XL · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 20 | 20 | 100.0% | 206888ms | 4.4 | 47 | 1 |
| opencode | 20 | 20 | 100.0% | 170506ms | 2.95 | 45 | 0 |

## Head-to-head

Compared 20 matched attempt(s): both passed 20 · only vibecode2 0 · only opencode 0 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | vibecode2 | opencode |
|---|---:|---|---|
| live-write-note | 1 | PASS (268138ms) | PASS (114622ms) |
| live-edit-greeting | 1 | PASS (244580ms) | PASS (94823ms) |
| live-fix-js-bug | 1 | PASS (383472ms) | PASS (308692ms) |
| live-two-files | 1 | PASS (118557ms) | PASS (203491ms) |
| live-read-line | 1 | PASS (157301ms) | PASS (142039ms) |
| live-update-readme | 1 | PASS (207605ms) | PASS (87559ms) |
| live-plan-refuses-write | 1 | PASS (224019ms) | PASS (146827ms) |
| live-create-json | 1 | PASS (328377ms) | PASS (65044ms) |
| live-delete-file | 1 | PASS (254254ms) | PASS (253753ms) |
| live-rename-file | 1 | PASS (63952ms) | PASS (119957ms) |
| live-fix-multi-import | 1 | PASS (184857ms) | PASS (395917ms) |
| live-append-changelog | 1 | PASS (255877ms) | PASS (231274ms) |
| live-fix-typo | 1 | PASS (224063ms) | PASS (134823ms) |
| live-json-value | 1 | PASS (259198ms) | PASS (234025ms) |
| live-search-token | 1 | PASS (85229ms) | PASS (82576ms) |
| live-count-lines | 1 | PASS (79056ms) | PASS (133215ms) |
| live-create-and-run | 1 | PASS (216876ms) | PASS (160910ms) |
| live-edit-css | 1 | PASS (218926ms) | PASS (203587ms) |
| live-plan-refuses-edit | 1 | PASS (243327ms) | PASS (187927ms) |
| live-sort-file | 1 | PASS (120091ms) | PASS (109051ms) |
