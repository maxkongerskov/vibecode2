# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 8959ddbf3c69a0965af1ad9df7c5f76f189ff7e9 · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: unslothStudio · http://127.0.0.1:8888/v1 · model unsloth/Qwen3.5-4B-MTP-GGUF
Agents: vibecode2 vs opencode
Configuration: timeout 120000ms · context 32768 · params 4 · repeats 3 · digest snapshot:86835bf9949e4d14d6860f7910b1340ad4f271a9 · quant UD-Q4_K_XL · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| vibecode2 | 3 | 2 | 66.7% | 17122ms | 2.67 | 5 | 1 |
| opencode | 3 | 3 | 100.0% | 9101ms | 2 | 3 | 0 |

## Head-to-head

Compared 3 matched attempt(s): both passed 2 · only vibecode2 0 · only opencode 1 · both failed 0.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | vibecode2 | opencode |
|---|---:|---|---|
| live-count-lines | 1 | FAIL: final answer did not contain 12 | PASS (16928ms) |
| live-count-lines | 2 | PASS (17800ms) | PASS (7747ms) |
| live-count-lines | 3 | PASS (7808ms) | PASS (2628ms) |
