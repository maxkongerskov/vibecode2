# VibeCode2 cross-agent benchmark

Mode: cross-agent
Revisions: VibeCode2 8959ddbf3c69a0965af1ad9df7c5f76f189ff7e9 · AgentCore 40e22f88fc7e847f643b2e297407b8f6f92dfcaf
Target: unslothStudio · http://127.0.0.1:8888/v1 · model unsloth/Qwen3.5-4B-MTP-GGUF
Agents: codex vs claude
Configuration: timeout 120000ms · context 32768 · params 4 · repeats 1 · digest unset · quant UD-Q4_K_XL · key env
Environment: darwin 27.3.0 (arm64) · Apple M3 Ultra · memory 512 GB

## Summary

| Agent | Attempts | Passed | Success | Avg wall | Avg steps | Tool calls | Tool errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| codex | 1 | 0 | 0.0% | 14020ms | 9 | 9 | 1 |
| claude | 1 | 0 | 0.0% | 34729ms | 28 | 10 | 7 |

## Head-to-head

Compared 1 matched attempt(s): both passed 0 · only codex 0 · only claude 0 · both failed 1.

Same endpoint, model, task fixtures, prompt, verifier, timeout and repeat count for every agent.

## Results

| Task | Attempt | codex | claude |
|---|---:|---|---|
| live-fix-js-bug | 1 | FAIL: math.js printed "" instead of 42 | FAIL: node math.js was not run with output 42 |
