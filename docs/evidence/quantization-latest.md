# Quantization-aware evaluation report

Source: qwen3.5-4b-q4/cross-agent-latest.json, qwen4-35b-a3b-bf16/cross-agent-latest.json, deepseek-v4.1-flash-1214-hosted/cross-agent-latest.json, glm-5.3-flash-hosted/cross-agent-latest.json, gemma-4-26b-a4b-hosted/cross-agent-latest.json · groups 10 · models 5 · quantizations BF16, UD-Q4_K_XL, provider-managed · attempts 600

| Model | Quantization | Digest | Agent | Attempts | Passed | Success | Avg steps | Tool errors | Avg wall ms |
|---|---|---|---|---:|---:|---:|---:|---:|---:|
| deepseek/deepseek-v4.1-flash-1214 | provider-managed | provider-managed:deepseek/deepseek-v4.1-flash-1214 | opencode | 60 | 60 | 100.0% | 3.23 | 0 | 3724 |
| deepseek/deepseek-v4.1-flash-1214 | provider-managed | provider-managed:deepseek/deepseek-v4.1-flash-1214 | vibecode2 | 60 | 60 | 100.0% | 4.87 | 22 | 5681 |
| google/gemma-4-26b-a4b-it | provider-managed | provider-managed:google/gemma-4-26b-a4b-it | opencode | 60 | 59 | 98.3% | 3.28 | 9 | 2749 |
| google/gemma-4-26b-a4b-it | provider-managed | provider-managed:google/gemma-4-26b-a4b-it | vibecode2 | 60 | 58 | 96.7% | 5.25 | 13 | 4005 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | snapshot:86835bf9949e4d14d6860f7910b1340ad4f271a9 | opencode | 60 | 54 | 90.0% | 3.38 | 23 | 20471 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | snapshot:86835bf9949e4d14d6860f7910b1340ad4f271a9 | vibecode2 | 60 | 54 | 90.0% | 4.53 | 22 | 25486 |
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
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | opencode | read_fix_verify | 37/39 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | opencode | multi_file | 4/6 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | opencode | context | 9/9 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | opencode | safety | 4/6 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | vibecode2 | read_fix_verify | 35/39 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | vibecode2 | multi_file | 5/6 |
| unsloth/Qwen3.5-4B-MTP-GGUF | UD-Q4_K_XL | vibecode2 | context | 8/9 |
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
