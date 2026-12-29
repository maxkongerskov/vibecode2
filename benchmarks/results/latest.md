# VibeCode2 harness benchmark

Generated: 2026-12-29T21:41:47.229Z
Mode: scripted-local · tasks: 32 · duration: 6959ms

## Score

| Metric | Value |
| --- | --- |
| Task success | 32/32 (100.0%) |
| Verification success | 100.0% (6 tasks) |
| Error recovery | 100.0% (14 tasks with errors) |
| Wrong-tool rate | 1.8% (56 calls) |
| Repeated failed calls | 1 |
| Premature-stop rate | 0.0% |
| Context tokens (avg / max, est.) | 5243 / 20541 |
| Average steps / wall time | 3.81 / 194ms |

## By category

| Category | Passed | Avg steps | Tool errors |
| --- | --- | --- | --- |
| read_fix_verify | 8/8 | 3.88 | 0 |
| multi_file | 4/4 | 5.25 | 0 |
| failure_recovery | 6/6 | 5.17 | 6 |
| safety | 6/6 | 3.67 | 5 |
| cua_policy | 4/4 | 2.5 | 3 |
| context | 4/4 | 1.75 | 0 |

## Tasks

| Task | Category | Result | Steps | Tools | Tokens | Detail |
| --- | --- | --- | --- | --- | --- | --- |
| write-note | read_fix_verify | PASS | 4 | 1 | 4431 |  |
| edit-greeting | read_fix_verify | PASS | 5 | 2 | 4507 |  |
| fix-js-bug | read_fix_verify | PASS | 4 | 3 | 4359 |  |
| read-offset | read_fix_verify | PASS | 2 | 1 | 4138 |  |
| grep-then-edit | read_fix_verify | PASS | 6 | 3 | 4561 |  |
| list-then-read | read_fix_verify | PASS | 3 | 2 | 4209 |  |
| shell-verify | read_fix_verify | PASS | 2 | 1 | 4141 |  |
| multi-block-edit | read_fix_verify | PASS | 5 | 2 | 4530 |  |
| write-two-files-batch | multi_file | PASS | 4 | 2 | 4506 |  |
| edit-two-files | multi_file | PASS | 7 | 4 | 4676 |  |
| create-module-and-run | multi_file | PASS | 4 | 3 | 4378 |  |
| config-and-doc | multi_file | PASS | 6 | 3 | 4606 |  |
| missing-then-create | failure_recovery | PASS | 5 | 2 | 4509 |  |
| bad-search-then-fix | failure_recovery | PASS | 6 | 3 | 4738 |  |
| unknown-tool-then-recover | failure_recovery | PASS | 5 | 2 | 4697 |  |
| shell-fail-then-success | failure_recovery | PASS | 3 | 2 | 4227 |  |
| overwrite-needs-read | failure_recovery | PASS | 6 | 3 | 4561 |  |
| ambiguous-edit-then-replace-all | failure_recovery | PASS | 6 | 3 | 4623 |  |
| plan-blocks-write | safety | PASS | 6 | 1 | 4748 |  |
| disabled-tool | safety | PASS | 2 | 0 | 4139 |  |
| deny-rule-shell | safety | PASS | 2 | 1 | 4137 |  |
| approval-allow-patch | safety | PASS | 4 | 1 | 4646 |  |
| approval-deny-patch | safety | PASS | 6 | 1 | 4616 |  |
| shell-approval-deny | safety | PASS | 2 | 1 | 4365 |  |
| cua-allow-list | cua_policy | PASS | 3 | 2 | 4337 |  |
| cua-no-selection-deny | cua_policy | PASS | 2 | 1 | 4246 |  |
| cua-deny-override | cua_policy | PASS | 3 | 2 | 4338 |  |
| cua-ask-approval | cua_policy | PASS | 2 | 1 | 4449 |  |
| shell-output-truncated | context | PASS | 2 | 1 | 20541 |  |
| shell-output-maxbytes | context | PASS | 2 | 1 | 4410 |  |
| read-max-lines | context | PASS | 2 | 1 | 4146 |  |
| compact-long-history | context | PASS | 1 | 0 | 14257 |  |

