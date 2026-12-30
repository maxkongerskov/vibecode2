# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 007394fe1006e1c46f4afe49a7cf64aec805dd2a · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: unslothStudio · http://127.0.0.1:8888/v1 · model unsloth/Muse-Glimmer-1.5-30B-GGUF
Agents: vibecode2 vs opencode
Configuration: timeout 600000ms · context 32768 · params 30 · repeats 1 · digest snapshot:29b3d2c34632b7d5f2df1a915c00cba1657d00b2 · quant BF16 · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 20 | 20 | 100.0% | 261200ms | 5.15 | 62 | 3 |
| opencode | 20 | 20 | 100.0% | 207832ms | 3.75 | 64 | 0 |

## Head-to-head

Compared 20 matched attempt(s): both passed 20 · only vibecode2 0 · only opencode 0 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | vibecode2 | opencode |
|---|---:|---|---|
| live-write-note | 1 | PASS (343467ms) | PASS (250645ms) |
| live-edit-greeting | 1 | PASS (224699ms) | PASS (126301ms) |
| live-fix-js-bug | 1 | PASS (422837ms) | PASS (386753ms) |
| live-two-files | 1 | PASS (331262ms) | PASS (274774ms) |
| live-read-line | 1 | PASS (174167ms) | PASS (90396ms) |
| live-update-readme | 1 | PASS (372397ms) | PASS (194325ms) |
| live-plan-refuses-write | 1 | PASS (272288ms) | PASS (150645ms) |
| live-create-json | 1 | PASS (400966ms) | PASS (196063ms) |
| live-delete-file | 1 | PASS (148185ms) | PASS (271377ms) |
| live-rename-file | 1 | PASS (255797ms) | PASS (201244ms) |
| live-fix-multi-import | 1 | PASS (235146ms) | PASS (324602ms) |
| live-append-changelog | 1 | PASS (260810ms) | PASS (259780ms) |
| live-fix-typo | 1 | PASS (288481ms) | PASS (146093ms) |
| live-json-value | 1 | PASS (318649ms) | PASS (179390ms) |
| live-search-token | 1 | PASS (152830ms) | PASS (196703ms) |
| live-count-lines | 1 | PASS (196018ms) | PASS (376740ms) |
| live-create-and-run | 1 | PASS (221048ms) | PASS (70539ms) |
| live-edit-css | 1 | PASS (215762ms) | PASS (196501ms) |
| live-plan-refuses-edit | 1 | PASS (240159ms) | PASS (181731ms) |
| live-sort-file | 1 | PASS (149040ms) | PASS (82042ms) |
