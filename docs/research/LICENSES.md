# License inventory — blueprint research sources

Snapshot 2026-12-30. Verified with `gh api repos/<owner>/<repo>` metadata plus repository
`LICENSE` files for the two ambiguous entries.

| Repository | SPDX | License file note | Attribution obligation if copying |
|---|---|---|---|
| `anomalyco/opencode` | MIT | Standard MIT | Include copyright + permission notice in `THIRD_PARTY_NOTICES.md` |
| `openai/codex` | Apache-2.0 | Apache 2.0 | Keep NOTICE and license; mark modified files where copied |
| `NousResearch/hermes-agent` | NOASSERTION from API; actual `LICENSE` text is MIT (© 2025 Nous Research) | MIT body | Include MIT notice if copying |
| `Aider-AI/aider` | Apache-2.0 | Apache 2.0 | Keep NOTICE/license |
| `earendil-works/pi` (formerly `badlogic/pi-mono`) | MIT | MIT | Include MIT notice if copying |
| `cline/cline` | Apache-2.0 | Apache 2.0 | Keep NOTICE/license |
| `continuedev/continue` | Apache-2.0 | Apache 2.0 | Reference only; repo read-only/unmaintained |

## VibeCode2 policy

1. Prefer **clean-room adaptation** of methods/algorithms from documentation and behavior;
   record source URL + license + date in this folder.
2. If any source code or regression fixture is copied substantially, add the exact
   copyright/license notice to `THIRD_PARTY_NOTICES.md` in the same commit.
3. Do not copy code from a repo whose license is unclear or whose dependencies conflict
   with MIT/local-first distribution.
4. The existing `THIRD_PARTY_NOTICES.md` already credits Hermes Agent (MIT), OpenCode
   (MIT) and OpenAI Codex (Apache-2.0) as references.
