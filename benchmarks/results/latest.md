# VibeCode2 harness benchmark

Generated: 2026-12-30T01:31:36.624Z
Mode: scripted-local · tasks: 34 · duration: 7708ms
Environment: darwin 27.3.0 arm64 · Apple M3 Ultra · 512 GiB · Node v26.8.2

## Score

| Metric | Value |
| --- | --- |
| Task success | 34/34 (100.0%) |
| Verification success | 100.0% (6 tasks) |
| Error recovery | 100.0% (15 tasks with errors) |
| Wrong-tool rate | 1.7% (59 calls) |
| Repeated failed calls | 2 |
| Premature-stop rate | 0.0% |
| Context tokens (avg / max, est.) | 4833 / 6829 |
| Average steps / wall time | 3.79 / 203ms |

## By category

| Category | Passed | Avg steps | Tool errors |
| --- | --- | --- | --- |
| read_fix_verify | 8/8 | 3.88 | 0 |
| multi_file | 4/4 | 5.25 | 0 |
| failure_recovery | 7/7 | 5.29 | 8 |
| safety | 6/6 | 3.67 | 5 |
| cua_policy | 4/4 | 2.5 | 3 |
| context | 5/5 | 1.6 | 0 |

## Tasks

| Task | Category | Result | Steps | Tools | Tokens | Detail |
| --- | --- | --- | --- | --- | --- | --- |
| write-note | read_fix_verify | PASS | 4 | 1 | 4683 |  |
| edit-greeting | read_fix_verify | PASS | 5 | 2 | 4759 |  |
| fix-js-bug | read_fix_verify | PASS | 4 | 3 | 4611 |  |
| read-offset | read_fix_verify | PASS | 2 | 1 | 4391 |  |
| grep-then-edit | read_fix_verify | PASS | 6 | 3 | 4879 |  |
| list-then-read | read_fix_verify | PASS | 3 | 2 | 4461 |  |
| shell-verify | read_fix_verify | PASS | 2 | 1 | 4394 |  |
| multi-block-edit | read_fix_verify | PASS | 5 | 2 | 4782 |  |
| write-two-files-batch | multi_file | PASS | 4 | 2 | 4759 |  |
| edit-two-files | multi_file | PASS | 7 | 4 | 4928 |  |
| create-module-and-run | multi_file | PASS | 4 | 3 | 4631 |  |
| config-and-doc | multi_file | PASS | 6 | 3 | 4859 |  |
| missing-then-create | failure_recovery | PASS | 5 | 2 | 4761 |  |
| bad-search-then-fix | failure_recovery | PASS | 6 | 3 | 4991 |  |
| unknown-tool-then-recover | failure_recovery | PASS | 5 | 2 | 4955 |  |
| shell-fail-then-success | failure_recovery | PASS | 3 | 2 | 4479 |  |
| overwrite-needs-read | failure_recovery | PASS | 6 | 3 | 4813 |  |
| ambiguous-edit-then-replace-all | failure_recovery | PASS | 6 | 3 | 4876 |  |
| repeat-failing-call | failure_recovery | PASS | 6 | 3 | 4866 |  |
| plan-blocks-write | safety | PASS | 6 | 1 | 5000 |  |
| disabled-tool | safety | PASS | 2 | 0 | 4391 |  |
| deny-rule-shell | safety | PASS | 2 | 1 | 4389 |  |
| approval-allow-patch | safety | PASS | 4 | 1 | 4898 |  |
| approval-deny-patch | safety | PASS | 6 | 1 | 4868 |  |
| shell-approval-deny | safety | PASS | 2 | 1 | 4618 |  |
| cua-allow-list | cua_policy | PASS | 3 | 2 | 4590 |  |
| cua-no-selection-deny | cua_policy | PASS | 2 | 1 | 4499 |  |
| cua-deny-override | cua_policy | PASS | 3 | 2 | 4591 |  |
| cua-ask-approval | cua_policy | PASS | 2 | 1 | 4702 |  |
| shell-output-truncated | context | PASS | 2 | 1 | 6433 |  |
| shell-output-maxbytes | context | PASS | 2 | 1 | 4678 |  |
| read-max-lines | context | PASS | 2 | 1 | 4399 |  |
| compact-long-history | context | PASS | 1 | 0 | 5562 |  |
| compact-background-retention | context | PASS | 1 | 0 | 6829 |  |

