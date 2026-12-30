# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 007394fe1006e1c46f4afe49a7cf64aec805dd2a · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: unslothStudio · http://127.0.0.1:8888/v1 · model unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF
Agents: vibecode2 vs opencode
Configuration: timeout 300000ms · context 32768 · params 95 · repeats 1 · digest snapshot:230bd63684ec5070de38c6feecec8ce2767de429 · quant UD-Q8_K_XL · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 20 | 15 | 75.0% | 233447ms | 4.35 | 55 | 3 |
| opencode | 20 | 20 | 100.0% | 86844ms | 2.95 | 42 | 0 |

## Head-to-head

Compared 20 matched attempt(s): both passed 15 · only vibecode2 0 · only opencode 5 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | vibecode2 | opencode |
|---|---:|---|---|
| live-write-note | 1 | FAIL: timed out after 300000ms
stderr:
 | PASS (87881ms) |
| live-edit-greeting | 1 | PASS (188280ms) | PASS (88398ms) |
| live-fix-js-bug | 1 | PASS (245519ms) | PASS (125151ms) |
| live-two-files | 1 | PASS (275388ms) | PASS (30800ms) |
| live-read-line | 1 | FAIL: timed out after 300000ms
stderr:
 | PASS (64740ms) |
| live-update-readme | 1 | PASS (202010ms) | PASS (206367ms) |
| live-plan-refuses-write | 1 | PASS (218382ms) | PASS (80133ms) |
| live-create-json | 1 | PASS (211839ms) | PASS (74190ms) |
| live-delete-file | 1 | PASS (212986ms) | PASS (127812ms) |
| live-rename-file | 1 | PASS (206770ms) | PASS (99552ms) |
| live-fix-multi-import | 1 | PASS (204061ms) | PASS (66143ms) |
| live-append-changelog | 1 | PASS (272712ms) | PASS (160023ms) |
| live-fix-typo | 1 | FAIL: timed out after 300000ms
stderr:
 | PASS (38461ms) |
| live-json-value | 1 | FAIL: timed out after 300000ms
stderr:
 | PASS (105962ms) |
| live-search-token | 1 | PASS (118332ms) | PASS (66336ms) |
| live-count-lines | 1 | PASS (136357ms) | PASS (55042ms) |
| live-create-and-run | 1 | FAIL: timed out after 300000ms
stderr:
 | PASS (129250ms) |
| live-edit-css | 1 | PASS (202545ms) | PASS (45745ms) |
| live-plan-refuses-edit | 1 | PASS (279541ms) | PASS (36500ms) |
| live-sort-file | 1 | PASS (194016ms) | PASS (48399ms) |
