# VibeCode2 harness benchmark

Generated: 2026-12-29T23:28:38.249Z
Mode: scripted-local · tasks: 33 · duration: 6940ms
Environment: darwin 27.3.0 arm64 · Apple M3 Ultra · 512 GiB · Node v26.8.2

## Score

| Metric | Value |
| --- | --- |
| Task success | 33/33 (100.0%) |
| Verification success | 100.0% (6 tasks) |
| Error recovery | 100.0% (15 tasks with errors) |
| Wrong-tool rate | 1.7% (59 calls) |
| Repeated failed calls | 2 |
| Premature-stop rate | 0.0% |
| Context tokens (avg / max, est.) | 4711 / 6410 |
| Average steps / wall time | 3.88 / 193ms |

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
| write-note | read_fix_verify | PASS | 4 | 1 | 4660 |  |
| edit-greeting | read_fix_verify | PASS | 5 | 2 | 4736 |  |
| fix-js-bug | read_fix_verify | PASS | 4 | 3 | 4588 |  |
| read-offset | read_fix_verify | PASS | 2 | 1 | 4368 |  |
| grep-then-edit | read_fix_verify | PASS | 6 | 3 | 4790 |  |
| list-then-read | read_fix_verify | PASS | 3 | 2 | 4438 |  |
| shell-verify | read_fix_verify | PASS | 2 | 1 | 4371 |  |
| multi-block-edit | read_fix_verify | PASS | 5 | 2 | 4759 |  |
| write-two-files-batch | multi_file | PASS | 4 | 2 | 4736 |  |
| edit-two-files | multi_file | PASS | 7 | 4 | 4905 |  |
| create-module-and-run | multi_file | PASS | 4 | 3 | 4608 |  |
| config-and-doc | multi_file | PASS | 6 | 3 | 4836 |  |
| missing-then-create | failure_recovery | PASS | 5 | 2 | 4738 |  |
| bad-search-then-fix | failure_recovery | PASS | 6 | 3 | 4968 |  |
| unknown-tool-then-recover | failure_recovery | PASS | 5 | 2 | 4932 |  |
| shell-fail-then-success | failure_recovery | PASS | 3 | 2 | 4456 |  |
| overwrite-needs-read | failure_recovery | PASS | 6 | 3 | 4790 |  |
| ambiguous-edit-then-replace-all | failure_recovery | PASS | 6 | 3 | 4853 |  |
| repeat-failing-call | failure_recovery | PASS | 6 | 3 | 4843 |  |
| plan-blocks-write | safety | PASS | 6 | 1 | 4977 |  |
| disabled-tool | safety | PASS | 2 | 0 | 4368 |  |
| deny-rule-shell | safety | PASS | 2 | 1 | 4366 |  |
| approval-allow-patch | safety | PASS | 4 | 1 | 4875 |  |
| approval-deny-patch | safety | PASS | 6 | 1 | 4845 |  |
| shell-approval-deny | safety | PASS | 2 | 1 | 4595 |  |
| cua-allow-list | cua_policy | PASS | 3 | 2 | 4567 |  |
| cua-no-selection-deny | cua_policy | PASS | 2 | 1 | 4476 |  |
| cua-deny-override | cua_policy | PASS | 3 | 2 | 4568 |  |
| cua-ask-approval | cua_policy | PASS | 2 | 1 | 4679 |  |
| shell-output-truncated | context | PASS | 2 | 1 | 6410 |  |
| shell-output-maxbytes | context | PASS | 2 | 1 | 4655 |  |
| read-max-lines | context | PASS | 2 | 1 | 4376 |  |
| compact-long-history | context | PASS | 1 | 0 | 4323 |  |

