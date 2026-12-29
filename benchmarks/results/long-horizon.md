# VibeCode2 harness benchmark

Generated: 2026-12-29T22:57:07.892Z
Mode: long-horizon · tasks: 3 · duration: 4134ms

## Score

| Metric | Value |
| --- | --- |
| Task success | 3/3 (100.0%) |
| Verification success | 100.0% (3 tasks) |
| Error recovery | 100.0% (3 tasks with errors) |
| Wrong-tool rate | 0.0% (33 calls) |
| Repeated failed calls | 0 |
| Premature-stop rate | 0.0% |
| Context tokens (avg / max, est.) | 6118 / 6119 |
| Average steps / wall time | 19 / 1366ms |

## By category

| Category | Passed | Avg steps | Tool errors |
| --- | --- | --- | --- |
| long_horizon | 3/3 | 19 | 4 |

## Tasks

| Task | Category | Result | Steps | Tools | Tokens | Detail |
| --- | --- | --- | --- | --- | --- | --- |
| repair-47-0 | long_horizon | PASS | 17 | 10 | 6119 | 7 turns; tokens 4520 → 4603 → 4705 → 4796 → 6119 → 5197 → 5297; dropped 11; contextGrowth, compaction, recovery, verification, diff |
| repair-47-1 | long_horizon | PASS | 19 | 11 | 6118 | 8 turns; tokens 4520 → 4603 → 4709 → 4800 → 6118 → 5141 → 5294 → 5394; dropped 11; contextGrowth, compaction, recovery, verification, diff |
| repair-47-2 | long_horizon | PASS | 21 | 12 | 6117 | 9 turns; tokens 4520 → 4603 → 4704 → 4795 → 6117 → 4942 → 5239 → 5393 → 5493; dropped 11; contextGrowth, compaction, recovery, verification, diff |

