# VibeCode2 harness benchmark

Generated: 2026-12-29T23:43:49.466Z
Mode: long-horizon · tasks: 4 · duration: 5010ms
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
| Context tokens (avg / max, est.) | 6138 / 6196 |
| Average steps / wall time | 18.5 / 1215ms |

## By category

| Category | Passed | Avg steps | Tool errors |
| --- | --- | --- | --- |
| long_horizon | 4/4 | 18.5 | 5 |

## Tasks

| Task | Category | Result | Steps | Tools | Tokens | Detail |
| --- | --- | --- | --- | --- | --- | --- |
| repair-47-0 | long_horizon | PASS | 17 | 10 | 6120 | 7 turns; tokens 4520 → 4603 → 4706 → 4797 → 6120 → 5197 → 5298; dropped 11; contextGrowth, compaction, recovery, verification, diff |
| repair-47-1 | long_horizon | PASS | 19 | 11 | 6118 | 8 turns; tokens 4520 → 4604 → 4709 → 4800 → 6118 → 5141 → 5294 → 5395; dropped 11; contextGrowth, compaction, recovery, verification, diff |
| repair-47-2 | long_horizon | PASS | 21 | 12 | 6118 | 9 turns; tokens 4520 → 4603 → 4705 → 4796 → 6118 → 4942 → 5240 → 5393 → 5494; dropped 11; contextGrowth, compaction, recovery, verification, diff |
| realistic-47 | long_horizon | PASS | 17 | 11 | 6196 | 6 turns; tokens 4530 → 4689 → 4785 → 4876 → 6196 → 5300; dropped 13; recovery, verification, diff |

