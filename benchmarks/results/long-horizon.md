# VibeCode2 harness benchmark

Generated: 2026-12-30T02:29:43.647Z
Mode: long-horizon · tasks: 4 · duration: 5233ms
Environment: darwin 27.3.0 arm64 · Apple M3 Ultra · 512 GiB · Node v26.8.2

## Score

| Metric | Value |
| --- | --- |
| Task success | 4/4 (100.0%) |
| Verification success | 100.0% (4 tasks) |
| Error recovery | 100.0% (4 tasks with errors) |
| Wrong-tool rate | 0.0% (44 calls) |
| Repeated failed calls | 0 |
| Premature-stop rate | 0.0% |
| Context tokens (avg / max, est.) | 5981 / 6029 |
| Average steps / wall time | 24 / 1256ms |

## By category

| Category | Passed | Avg steps | Tool errors |
| --- | --- | --- | --- |
| long_horizon | 4/4 | 24 | 5 |

## Tasks

| Task | Category | Result | Steps | Tools | Tokens | Detail |
| --- | --- | --- | --- | --- | --- | --- |
| repair-47-0 | long_horizon | PASS | 23 | 10 | 5966 | 7 turns; tokens 4543 → 4626 → 4729 → 4820 → 5966 → 5358 → 5400; dropped 11; contextGrowth, compaction, recovery, verification, diff |
| repair-47-1 | long_horizon | PASS | 25 | 11 | 5964 | 8 turns; tokens 4543 → 4627 → 4732 → 4823 → 5964 → 5280 → 5455 → 5497; dropped 11; contextGrowth, compaction, recovery, verification, diff |
| repair-47-2 | long_horizon | PASS | 27 | 12 | 5963 | 9 turns; tokens 4543 → 4626 → 4728 → 4819 → 5963 → 4788 → 5379 → 5553 → 5596; dropped 11; contextGrowth, compaction, recovery, verification, diff |
| realistic-47 | long_horizon | PASS | 21 | 11 | 6029 | 6 turns; tokens 4553 → 4712 → 4808 → 4899 → 6029 → 5359; dropped 13; recovery, verification, diff |

