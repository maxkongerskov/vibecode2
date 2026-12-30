# Quantization-aware evaluation report

Source: offline-schema-fixture (not live model evidence) · groups 4 · models 1 · quantizations MLX-4bit, Q4_K_M, Q5_K_M, Q8_0 · attempts 24

| Model | Quantization | Digest | Agent | Attempts | Passed | Success | Avg steps | Tool errors | Avg wall ms |
|---|---|---|---|---:|---:|---:|---:|---:|---:|
| qwen3-8b | MLX-4bit | sha256:mlxfixture | vibecode2 | 6 | 4 | 66.7% | 3 | 2 | 1150 |
| qwen3-8b | Q4_K_M | sha256:q4fixture | vibecode2 | 6 | 3 | 50.0% | 3 | 2 | 1150 |
| qwen3-8b | Q5_K_M | sha256:q5fixture | vibecode2 | 6 | 4 | 66.7% | 3 | 2 | 1150 |
| qwen3-8b | Q8_0 | sha256:q8fixture | vibecode2 | 6 | 4 | 66.7% | 3 | 2 | 1150 |

## Category breakdown

| Model | Quantization | Agent | Category | Passed / Attempts |
|---|---|---|---|---:|
| qwen3-8b | MLX-4bit | vibecode2 | read_fix_verify | 1/2 |
| qwen3-8b | MLX-4bit | vibecode2 | multi_file | 2/2 |
| qwen3-8b | MLX-4bit | vibecode2 | context | 1/2 |
| qwen3-8b | Q4_K_M | vibecode2 | read_fix_verify | 1/2 |
| qwen3-8b | Q4_K_M | vibecode2 | multi_file | 1/2 |
| qwen3-8b | Q4_K_M | vibecode2 | context | 1/2 |
| qwen3-8b | Q5_K_M | vibecode2 | read_fix_verify | 1/2 |
| qwen3-8b | Q5_K_M | vibecode2 | multi_file | 1/2 |
| qwen3-8b | Q5_K_M | vibecode2 | context | 2/2 |
| qwen3-8b | Q8_0 | vibecode2 | read_fix_verify | 1/2 |
| qwen3-8b | Q8_0 | vibecode2 | multi_file | 2/2 |
| qwen3-8b | Q8_0 | vibecode2 | context | 1/2 |

All data comes from explicit opt-in benchmark reports; no telemetry or server keys are included.
