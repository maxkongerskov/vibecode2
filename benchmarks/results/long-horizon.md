# VibeCode2 harness benchmark

Generated: 2026-12-30T05:11:14.889Z
Mode: long-horizon · tasks: 4 · duration: 5154ms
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
| Context tokens (avg / max, est.) | 5978 / 6026 |
| Average steps / wall time | 24 / 1278ms |

## By category

| Category | Passed | Avg steps | Tool errors |
| --- | --- | --- | --- |
| long_horizon | 4/4 | 24 | 5 |

## Tasks

| Task | Category | Result | Steps | Tools | Tokens | Detail |
| --- | --- | --- | --- | --- | --- | --- |
| repair-47-0 | long_horizon | PASS | 23 | 10 | 5963 | 7 turns; tokens 4541 → 4621 → 4726 → 4817 → 5963 → 5358 → 5400; dropped 11; contextGrowth, compaction, recovery, verification, diff |
| repair-47-1 | long_horizon | PASS | 25 | 11 | 5961 | 8 turns; tokens 4541 → 4622 → 4730 → 4821 → 5961 → 5280 → 5455 → 5497; dropped 11; contextGrowth, compaction, recovery, verification, diff |
| repair-47-2 | long_horizon | PASS | 27 | 12 | 5961 | 9 turns; tokens 4541 → 4621 → 4725 → 4816 → 5961 → 4785 → 5379 → 5553 → 5596; dropped 11; contextGrowth, compaction, recovery, verification, diff |
| realistic-47 | long_horizon | PASS | 21 | 11 | 6026 | 6 turns; tokens 4551 → 4707 → 4805 → 4896 → 6026 → 5359; dropped 13; recovery, verification, diff |

