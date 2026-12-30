# Family prompt guidance A/B

Decision: **neutral** — Accuracy is within the 5-point noise band; keep the lower-token variant and re-run if needed.

| Variant | Attempts | Passed | Success | Tool errors | Tokens | Wall ms |
|---|---:|---:|---:|---:|---:|---:|
| with guidance | 60 | 54 | 90.0% | 22 | 2702388 | 1529134 |
| without guidance | 60 | 53 | 88.3% | 22 | 2649052 | 2139773 |

Delta success points (without − with): -1.7
Flipped tasks: live-rename-file, live-count-lines
