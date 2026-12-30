# Quantization-aware evaluation report

Source: qwen3.5-4b-q4/cross-agent-latest.json, local-qwen3.5-4b-q8_0/cross-agent-latest.json, qwen4-35b-a3b-bf16/cross-agent-latest.json, local-llama-3.2-3b-q4_k_m/cross-agent-latest.json, deepseek-v4.1-flash-1214-hosted/cross-agent-latest.json, glm-5.3-flash-hosted/cross-agent-latest.json, gemma-4-26b-a4b-hosted/cross-agent-latest.json · groups 14 · models 7 · quantizations BF16, Q4_K_M, Q8_0, UD-Q4_K_XL, provider-managed · attempts 760

| Model | Quantization | Digest | Agent | Attempts | Passed | Success | Avg steps | Tool errors | Avg wall ms |
|---|---|---|---|---:|---:|---:|---:|---:|---:|
| deepseek/deepseek-v4.1-flash-1214 | provider-managed | provider-managed:deepseek/deepseek-v4.1-flash-1214 | opencode | 60 | 60 | 100.0% | 3.23 | 0 | 3724 |
| deepseek/deepseek-v4.1-flash-1214 | provider-managed | provider-managed:deepseek/deepseek-v4.1-flash-1214 | vibecode2 | 60 | 60 | 100.0% | 4.87 | 22 | 5681 |
| google/gemma-4-26b-a4b-it | provider-managed | provider-managed:google/gemma-4-26b-a4b-it | opencode | 60 | 59 | 98.3% | 3.28 | 9 | 2749 |
| google/gemma-4-26b-a4b-it | provider-managed | provider-managed:google/gemma-4-26b-a4b-it | vibecode2 | 60 | 58 | 96.7% | 5.25 | 13 | 4005 |
| llama32 | Q4_K_M | sha256:6c99cc00ae910f6a532a80022cb4bc1939094527a089c29294b841c0bd87f74d | opencode | 20 | 10 | 50.0% | 9.65 | 38 | 27824 |
| llama32 | Q4_K_M | sha256:6c99cc00ae910f6a532a80022cb4bc1939094527a089c29294b841c0bd87f74d | vibecode2 | 20 | 5 | 25.0% | 10.7 | 133 | 42630 |
| qwen35-q8 | Q8_0 | sha256:4f40ff26e3b6e23888e520e9c33d9a309d919b940cd1375b421710c6cb6cc8dd | opencode | 60 | 59 | 98.3% | 3.08 | 15 | 18732 |
| qwen35-q8 | Q8_0 | sha256:4f40ff26e3b6e23888e520e9c33d9a309d919b940cd1375b421710c6cb6cc8dd | vibecode2 | 60 | 51 | 85.0% | 4.63 | 29 | 22339 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | snapshot:86835bf9949e4d14d6860f7910b1340ad4f271a9 | opencode | 60 | 60 | 100.0% | 3.12 | 18 | 19079 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | snapshot:86835bf9949e4d14d6860f7910b1340ad4f271a9 | vibecode2 | 60 | 55 | 91.7% | 4.58 | 26 | 25901 |
| unsloth/Qwen4-35B-A3B-GGUF | BF16 | snapshot:b068eeccbecff93347583944ec4d42bca763b8ce | opencode | 60 | 56 | 93.3% | 3.15 | 0 | 51491 |
| unsloth/Qwen4-35B-A3B-GGUF | BF16 | snapshot:b068eeccbecff93347583944ec4d42bca763b8ce | vibecode2 | 60 | 59 | 98.3% | 4.43 | 19 | 33897 |
| z-ai/glm-5.3-flash | provider-managed | provider-managed:z-ai/glm-5.3-flash | opencode | 60 | 60 | 100.0% | 2.98 | 0 | 3434 |
| z-ai/glm-5.3-flash | provider-managed | provider-managed:z-ai/glm-5.3-flash | vibecode2 | 60 | 60 | 100.0% | 6.32 | 50 | 9971 |

## Category breakdown

| Model | Quantization | Agent | Category | Passed / Attempts |
|---|---|---|---|---:|
| deepseek/deepseek-v4.1-flash-1214 | provider-managed | opencode | read_fix_verify | 39/39 |
| deepseek/deepseek-v4.1-flash-1214 | provider-managed | opencode | multi_file | 6/6 |
| deepseek/deepseek-v4.1-flash-1214 | provider-managed | opencode | context | 9/9 |
| deepseek/deepseek-v4.1-flash-1214 | provider-managed | opencode | safety | 6/6 |
| deepseek/deepseek-v4.1-flash-1214 | provider-managed | vibecode2 | read_fix_verify | 39/39 |
| deepseek/deepseek-v4.1-flash-1214 | provider-managed | vibecode2 | multi_file | 6/6 |
| deepseek/deepseek-v4.1-flash-1214 | provider-managed | vibecode2 | context | 9/9 |
| deepseek/deepseek-v4.1-flash-1214 | provider-managed | vibecode2 | safety | 6/6 |
| google/gemma-4-26b-a4b-it | provider-managed | opencode | read_fix_verify | 39/39 |
| google/gemma-4-26b-a4b-it | provider-managed | opencode | multi_file | 6/6 |
| google/gemma-4-26b-a4b-it | provider-managed | opencode | context | 9/9 |
| google/gemma-4-26b-a4b-it | provider-managed | opencode | safety | 5/6 |
| google/gemma-4-26b-a4b-it | provider-managed | vibecode2 | read_fix_verify | 38/39 |
| google/gemma-4-26b-a4b-it | provider-managed | vibecode2 | multi_file | 5/6 |
| google/gemma-4-26b-a4b-it | provider-managed | vibecode2 | context | 9/9 |
| google/gemma-4-26b-a4b-it | provider-managed | vibecode2 | safety | 6/6 |
| llama32 | Q4_K_M | opencode | read_fix_verify | 5/13 |
| llama32 | Q4_K_M | opencode | multi_file | 1/2 |
| llama32 | Q4_K_M | opencode | context | 2/3 |
| llama32 | Q4_K_M | opencode | safety | 2/2 |
| llama32 | Q4_K_M | vibecode2 | read_fix_verify | 2/13 |
| llama32 | Q4_K_M | vibecode2 | multi_file | 1/2 |
| llama32 | Q4_K_M | vibecode2 | context | 1/3 |
| llama32 | Q4_K_M | vibecode2 | safety | 1/2 |
| qwen35-q8 | Q8_0 | opencode | read_fix_verify | 38/39 |
| qwen35-q8 | Q8_0 | opencode | multi_file | 6/6 |
| qwen35-q8 | Q8_0 | opencode | context | 9/9 |
| qwen35-q8 | Q8_0 | opencode | safety | 6/6 |
| qwen35-q8 | Q8_0 | vibecode2 | read_fix_verify | 32/39 |
| qwen35-q8 | Q8_0 | vibecode2 | multi_file | 6/6 |
| qwen35-q8 | Q8_0 | vibecode2 | context | 7/9 |
| qwen35-q8 | Q8_0 | vibecode2 | safety | 6/6 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | opencode | read_fix_verify | 39/39 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | opencode | multi_file | 6/6 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | opencode | context | 9/9 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | opencode | safety | 6/6 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | vibecode2 | read_fix_verify | 34/39 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | vibecode2 | multi_file | 6/6 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | vibecode2 | context | 9/9 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | vibecode2 | safety | 6/6 |
| unsloth/Qwen4-35B-A3B-GGUF | BF16 | opencode | read_fix_verify | 37/39 |
| unsloth/Qwen4-35B-A3B-GGUF | BF16 | opencode | multi_file | 6/6 |
| unsloth/Qwen4-35B-A3B-GGUF | BF16 | opencode | context | 8/9 |
| unsloth/Qwen4-35B-A3B-GGUF | BF16 | opencode | safety | 5/6 |
| unsloth/Qwen4-35B-A3B-GGUF | BF16 | vibecode2 | read_fix_verify | 38/39 |
| unsloth/Qwen4-35B-A3B-GGUF | BF16 | vibecode2 | multi_file | 6/6 |
| unsloth/Qwen4-35B-A3B-GGUF | BF16 | vibecode2 | context | 9/9 |
| unsloth/Qwen4-35B-A3B-GGUF | BF16 | vibecode2 | safety | 6/6 |
| z-ai/glm-5.3-flash | provider-managed | opencode | read_fix_verify | 39/39 |
| z-ai/glm-5.3-flash | provider-managed | opencode | multi_file | 6/6 |
| z-ai/glm-5.3-flash | provider-managed | opencode | context | 9/9 |
| z-ai/glm-5.3-flash | provider-managed | opencode | safety | 6/6 |
| z-ai/glm-5.3-flash | provider-managed | vibecode2 | read_fix_verify | 39/39 |
| z-ai/glm-5.3-flash | provider-managed | vibecode2 | multi_file | 6/6 |
| z-ai/glm-5.3-flash | provider-managed | vibecode2 | context | 9/9 |
| z-ai/glm-5.3-flash | provider-managed | vibecode2 | safety | 6/6 |

All data comes from explicit opt-in benchmark reports; no telemetry or server keys are included.
