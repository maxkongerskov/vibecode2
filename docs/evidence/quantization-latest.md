# Quantization-aware evaluation report

Source: qwen4-35b-a3b-bf16/cross-agent-latest.json, local-muse-glimmer-1.5-30b-bf16/cross-agent-latest.json, local-mistral-5-preview-95b-q8/cross-agent-latest.json, local-deepseek-v4.1-flash-1214-q2/cross-agent-latest.json, deepseek-v4.1-flash-1214-hosted/cross-agent-latest.json, glm-5.3-flash-hosted/cross-agent-latest.json, gemma-4-26b-a4b-hosted/cross-agent-latest.json · groups 14 · models 7 · quantizations BF16, UD-Q2_K_XL, UD-Q8_K_XL, provider-managed · attempts 600

| Model | Quantization | Digest | Agent | Attempts | Passed | Success | Avg steps | Tool errors | Avg wall ms |
|---|---|---|---|---:|---:|---:|---:|---:|---:|
| deepseek/deepseek-v4.1-flash-1214 | provider-managed | provider-managed:deepseek/deepseek-v4.1-flash-1214 | opencode | 60 | 60 | 100.0% | 3.23 | 0 | 3724 |
| deepseek/deepseek-v4.1-flash-1214 | provider-managed | provider-managed:deepseek/deepseek-v4.1-flash-1214 | vibecode2 | 60 | 60 | 100.0% | 4.87 | 22 | 5681 |
| google/gemma-4-26b-a4b-it | provider-managed | provider-managed:google/gemma-4-26b-a4b-it | opencode | 60 | 59 | 98.3% | 3.28 | 9 | 2749 |
| google/gemma-4-26b-a4b-it | provider-managed | provider-managed:google/gemma-4-26b-a4b-it | vibecode2 | 60 | 58 | 96.7% | 5.25 | 13 | 4005 |
| unsloth/DeepSeek-V4.1-Flash-1214-GGUF | UD-Q2_K_XL | snapshot:d84dcdef7b153330554f89c54070152486b12b8f | opencode | 20 | 20 | 100.0% | 2.95 | 0 | 170506 |
| unsloth/DeepSeek-V4.1-Flash-1214-GGUF | UD-Q2_K_XL | snapshot:d84dcdef7b153330554f89c54070152486b12b8f | vibecode2 | 20 | 20 | 100.0% | 4.4 | 1 | 206888 |
| unsloth/Muse-Glimmer-1.5-30B-GGUF | BF16 | snapshot:29b3d2c34632b7d5f2df1a915c00cba1657d00b2 | opencode | 20 | 20 | 100.0% | 3.75 | 0 | 207832 |
| unsloth/Muse-Glimmer-1.5-30B-GGUF | BF16 | snapshot:29b3d2c34632b7d5f2df1a915c00cba1657d00b2 | vibecode2 | 20 | 20 | 100.0% | 5.15 | 3 | 261200 |
| unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF | UD-Q8_K_XL | snapshot:230bd63684ec5070de38c6feecec8ce2767de429 | opencode | 20 | 20 | 100.0% | 2.95 | 0 | 86844 |
| unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF | UD-Q8_K_XL | snapshot:230bd63684ec5070de38c6feecec8ce2767de429 | vibecode2 | 20 | 15 | 75.0% | 4.35 | 3 | 233447 |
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
| unsloth/DeepSeek-V4.1-Flash-1214-GGUF | UD-Q2_K_XL | opencode | read_fix_verify | 13/13 |
| unsloth/DeepSeek-V4.1-Flash-1214-GGUF | UD-Q2_K_XL | opencode | multi_file | 2/2 |
| unsloth/DeepSeek-V4.1-Flash-1214-GGUF | UD-Q2_K_XL | opencode | context | 3/3 |
| unsloth/DeepSeek-V4.1-Flash-1214-GGUF | UD-Q2_K_XL | opencode | safety | 2/2 |
| unsloth/DeepSeek-V4.1-Flash-1214-GGUF | UD-Q2_K_XL | vibecode2 | read_fix_verify | 13/13 |
| unsloth/DeepSeek-V4.1-Flash-1214-GGUF | UD-Q2_K_XL | vibecode2 | multi_file | 2/2 |
| unsloth/DeepSeek-V4.1-Flash-1214-GGUF | UD-Q2_K_XL | vibecode2 | context | 3/3 |
| unsloth/DeepSeek-V4.1-Flash-1214-GGUF | UD-Q2_K_XL | vibecode2 | safety | 2/2 |
| unsloth/Muse-Glimmer-1.5-30B-GGUF | BF16 | opencode | read_fix_verify | 13/13 |
| unsloth/Muse-Glimmer-1.5-30B-GGUF | BF16 | opencode | multi_file | 2/2 |
| unsloth/Muse-Glimmer-1.5-30B-GGUF | BF16 | opencode | context | 3/3 |
| unsloth/Muse-Glimmer-1.5-30B-GGUF | BF16 | opencode | safety | 2/2 |
| unsloth/Muse-Glimmer-1.5-30B-GGUF | BF16 | vibecode2 | read_fix_verify | 13/13 |
| unsloth/Muse-Glimmer-1.5-30B-GGUF | BF16 | vibecode2 | multi_file | 2/2 |
| unsloth/Muse-Glimmer-1.5-30B-GGUF | BF16 | vibecode2 | context | 3/3 |
| unsloth/Muse-Glimmer-1.5-30B-GGUF | BF16 | vibecode2 | safety | 2/2 |
| unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF | UD-Q8_K_XL | opencode | read_fix_verify | 13/13 |
| unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF | UD-Q8_K_XL | opencode | multi_file | 2/2 |
| unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF | UD-Q8_K_XL | opencode | context | 3/3 |
| unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF | UD-Q8_K_XL | opencode | safety | 2/2 |
| unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF | UD-Q8_K_XL | vibecode2 | read_fix_verify | 9/13 |
| unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF | UD-Q8_K_XL | vibecode2 | multi_file | 2/2 |
| unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF | UD-Q8_K_XL | vibecode2 | context | 2/3 |
| unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF | UD-Q8_K_XL | vibecode2 | safety | 2/2 |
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
