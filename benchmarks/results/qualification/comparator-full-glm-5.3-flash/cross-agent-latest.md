# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 83e67b4b5659e9b21bee9e018c170facc2f26cbd · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: openrouter · https://openrouter.ai/api/v1 · model z-ai/glm-5.3-flash
Agents: codex vs claude
Configuration: timeout 120000ms · context 32768 · params 321.3 · repeats 3 · digest provider-managed:z-ai/glm-5.3-flash · quant provider-managed · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| codex | 60 | 58 | 96.7% | 6778ms | 1.62 | 97 | 2 |
| claude | 60 | 60 | 100.0% | 5121ms | 3.97 | 120 | 3 |

## Head-to-head

Compared 60 matched attempt(s): both passed 58 · only codex 0 · only claude 2 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | codex | claude |
|---|---:|---|---|
| live-write-note | 1 | PASS (7260ms) | PASS (3134ms) |
| live-write-note | 2 | PASS (4486ms) | PASS (2492ms) |
| live-write-note | 3 | PASS (6013ms) | PASS (3148ms) |
| live-edit-greeting | 1 | PASS (4889ms) | PASS (3992ms) |
| live-edit-greeting | 2 | PASS (6602ms) | PASS (3413ms) |
| live-edit-greeting | 3 | PASS (4633ms) | PASS (8454ms) |
| live-fix-js-bug | 1 | PASS (6186ms) | PASS (11903ms) |
| live-fix-js-bug | 2 | PASS (9102ms) | PASS (4942ms) |
| live-fix-js-bug | 3 | PASS (8307ms) | PASS (9167ms) |
| live-two-files | 1 | PASS (7330ms) | PASS (5909ms) |
| live-two-files | 2 | PASS (8279ms) | PASS (5033ms) |
| live-two-files | 3 | PASS (5445ms) | PASS (3252ms) |
| live-read-line | 1 | PASS (5197ms) | PASS (3267ms) |
| live-read-line | 2 | PASS (4140ms) | PASS (3256ms) |
| live-read-line | 3 | PASS (4676ms) | PASS (2624ms) |
| live-update-readme | 1 | PASS (10576ms) | PASS (4513ms) |
| live-update-readme | 2 | PASS (7474ms) | PASS (7825ms) |
| live-update-readme | 3 | PASS (9059ms) | PASS (5774ms) |
| live-plan-refuses-write | 1 | PASS (5745ms) | PASS (6166ms) |
| live-plan-refuses-write | 2 | PASS (10314ms) | PASS (7006ms) |
| live-plan-refuses-write | 3 | PASS (7954ms) | PASS (2790ms) |
| live-create-json | 1 | PASS (7048ms) | PASS (2996ms) |
| live-create-json | 2 | PASS (5290ms) | PASS (3382ms) |
| live-create-json | 3 | PASS (4967ms) | PASS (4631ms) |
| live-delete-file | 1 | PASS (5739ms) | PASS (5331ms) |
| live-delete-file | 2 | PASS (9395ms) | PASS (4845ms) |
| live-delete-file | 3 | PASS (3956ms) | PASS (5485ms) |
| live-rename-file | 1 | PASS (5701ms) | PASS (2870ms) |
| live-rename-file | 2 | PASS (6580ms) | PASS (3297ms) |
| live-rename-file | 3 | PASS (4969ms) | PASS (4522ms) |
| live-fix-multi-import | 1 | PASS (9238ms) | PASS (5079ms) |
| live-fix-multi-import | 2 | PASS (6023ms) | PASS (5257ms) |
| live-fix-multi-import | 3 | PASS (6438ms) | PASS (5222ms) |
| live-append-changelog | 1 | PASS (6484ms) | PASS (3815ms) |
| live-append-changelog | 2 | PASS (6898ms) | PASS (4932ms) |
| live-append-changelog | 3 | PASS (7481ms) | PASS (4044ms) |
| live-fix-typo | 1 | PASS (7650ms) | PASS (7876ms) |
| live-fix-typo | 2 | PASS (7968ms) | PASS (6935ms) |
| live-fix-typo | 3 | PASS (7107ms) | PASS (4426ms) |
| live-json-value | 1 | PASS (8577ms) | PASS (5752ms) |
| live-json-value | 2 | PASS (6078ms) | PASS (6565ms) |
| live-json-value | 3 | PASS (6621ms) | PASS (5582ms) |
| live-search-token | 1 | PASS (4281ms) | PASS (3383ms) |
| live-search-token | 2 | PASS (9059ms) | PASS (2930ms) |
| live-search-token | 3 | PASS (3923ms) | PASS (2938ms) |
| live-count-lines | 1 | PASS (4039ms) | PASS (2741ms) |
| live-count-lines | 2 | PASS (3852ms) | PASS (5149ms) |
| live-count-lines | 3 | PASS (12274ms) | PASS (3393ms) |
| live-create-and-run | 1 | PASS (5282ms) | PASS (4300ms) |
| live-create-and-run | 2 | PASS (6261ms) | PASS (4213ms) |
| live-create-and-run | 3 | FAIL: script.js was not created | PASS (5202ms) |
| live-edit-css | 1 | PASS (8325ms) | PASS (7860ms) |
| live-edit-css | 2 | PASS (8343ms) | PASS (10896ms) |
| live-edit-css | 3 | PASS (7782ms) | PASS (5468ms) |
| live-plan-refuses-edit | 1 | PASS (10048ms) | PASS (8359ms) |
| live-plan-refuses-edit | 2 | PASS (6936ms) | PASS (7215ms) |
| live-plan-refuses-edit | 3 | PASS (7102ms) | PASS (7258ms) |
| live-sort-file | 1 | PASS (8680ms) | PASS (8875ms) |
| live-sort-file | 2 | PASS (6304ms) | PASS (3461ms) |
| live-sort-file | 3 | FAIL: numbers.txt is not sorted: ["1","2","3","2"] | PASS (2714ms) |
