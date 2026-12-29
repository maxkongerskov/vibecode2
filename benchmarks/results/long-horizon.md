# VibeCode2 harness benchmark

Generated: 2026-12-29T23:27:37.492Z
Mode: long-horizon · tasks: 3 · duration: 3753ms
Environment: darwin 27.3.0 arm64 · Apple M3 Ultra · 512 GiB · Node v26.8.2

## Score

| Metric | Value |
| --- | --- |
| Task success | 3/3 (100.0%) |
| Verification success | 100.0% (3 tasks) |
| Error recovery | 100.0% (3 tasks with errors) |
| Wrong-tool rate | 0.0% (33 calls) |
| Repeated failed calls | 0 |
| Premature-stop rate | 0.0% |
| Context tokens (avg / max, est.) | 6119 / 6120 |
| Average steps / wall time | 19 / 1231ms |

## By category

| Category | Passed | Avg steps | Tool errors |
| --- | --- | --- | --- |
| long_horizon | 3/3 | 19 | 4 |

## Tasks

| Task | Category | Result | Steps | Tools | Tokens | Detail |
| --- | --- | --- | --- | --- | --- | --- |
| repair-47-0 | long_horizon | PASS | 17 | 10 | 6120 | 7 turns; tokens 4520 → 4603 → 4706 → 4797 → 6120 → 5197 → 5298; dropped 11; contextGrowth, compaction, recovery, verification, diff |
| repair-47-1 | long_horizon | PASS | 19 | 11 | 6118 | 8 turns; tokens 4520 → 4604 → 4709 → 4800 → 6118 → 5141 → 5294 → 5395; dropped 11; contextGrowth, compaction, recovery, verification, diff |
| repair-47-2 | long_horizon | PASS | 21 | 12 | 6118 | 9 turns; tokens 4520 → 4603 → 4705 → 4796 → 6118 → 4942 → 5240 → 5393 → 5494; dropped 11; contextGrowth, compaction, recovery, verification, diff |

