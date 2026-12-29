# VibeCode2 harness benchmark

Generated: 2026-12-29T22:05:55.887Z
Mode: scripted-local · tasks: 33 · duration: 6818ms

## Score

| Metric | Value |
| --- | --- |
| Task success | 33/33 (100.0%) |
| Verification success | 100.0% (6 tasks) |
| Error recovery | 100.0% (15 tasks with errors) |
| Wrong-tool rate | 1.7% (59 calls) |
| Repeated failed calls | 2 |
| Premature-stop rate | 0.0% |
| Context tokens (avg / max, est.) | 5296 / 20608 |
| Average steps / wall time | 3.88 / 190ms |

## By category

| Category | Passed | Avg steps | Tool errors |
| --- | --- | --- | --- |
| read_fix_verify | 8/8 | 3.88 | 0 |
| multi_file | 4/4 | 5.25 | 0 |
| failure_recovery | 7/7 | 5.29 | 8 |
| safety | 6/6 | 3.67 | 5 |
| cua_policy | 4/4 | 2.5 | 3 |
| context | 4/4 | 1.75 | 0 |

## Tasks

| Task | Category | Result | Steps | Tools | Tokens | Detail |
| --- | --- | --- | --- | --- | --- | --- |
| write-note | read_fix_verify | PASS | 4 | 1 | 4502 |  |
| edit-greeting | read_fix_verify | PASS | 5 | 2 | 4578 |  |
| fix-js-bug | read_fix_verify | PASS | 4 | 3 | 4430 |  |
| read-offset | read_fix_verify | PASS | 2 | 1 | 4210 |  |
| grep-then-edit | read_fix_verify | PASS | 6 | 3 | 4632 |  |
| list-then-read | read_fix_verify | PASS | 3 | 2 | 4280 |  |
| shell-verify | read_fix_verify | PASS | 2 | 1 | 4213 |  |
| multi-block-edit | read_fix_verify | PASS | 5 | 2 | 4601 |  |
| write-two-files-batch | multi_file | PASS | 4 | 2 | 4578 |  |
| edit-two-files | multi_file | PASS | 7 | 4 | 4747 |  |
| create-module-and-run | multi_file | PASS | 4 | 3 | 4450 |  |
| config-and-doc | multi_file | PASS | 6 | 3 | 4678 |  |
| missing-then-create | failure_recovery | PASS | 5 | 2 | 4580 |  |
| bad-search-then-fix | failure_recovery | PASS | 6 | 3 | 4810 |  |
| unknown-tool-then-recover | failure_recovery | PASS | 5 | 2 | 4769 |  |
| shell-fail-then-success | failure_recovery | PASS | 3 | 2 | 4298 |  |
| overwrite-needs-read | failure_recovery | PASS | 6 | 3 | 4632 |  |
| ambiguous-edit-then-replace-all | failure_recovery | PASS | 6 | 3 | 4695 |  |
| repeat-failing-call | failure_recovery | PASS | 6 | 3 | 4685 |  |
| plan-blocks-write | safety | PASS | 6 | 1 | 4819 |  |
| disabled-tool | safety | PASS | 2 | 0 | 4210 |  |
| deny-rule-shell | safety | PASS | 2 | 1 | 4208 |  |
| approval-allow-patch | safety | PASS | 4 | 1 | 4717 |  |
| approval-deny-patch | safety | PASS | 6 | 1 | 4687 |  |
| shell-approval-deny | safety | PASS | 2 | 1 | 4437 |  |
| cua-allow-list | cua_policy | PASS | 3 | 2 | 4409 |  |
| cua-no-selection-deny | cua_policy | PASS | 2 | 1 | 4318 |  |
| cua-deny-override | cua_policy | PASS | 3 | 2 | 4410 |  |
| cua-ask-approval | cua_policy | PASS | 2 | 1 | 4521 |  |
| shell-output-truncated | context | PASS | 2 | 1 | 20608 |  |
| shell-output-maxbytes | context | PASS | 2 | 1 | 4497 |  |
| read-max-lines | context | PASS | 2 | 1 | 4218 |  |
| compact-long-history | context | PASS | 1 | 0 | 14329 |  |

