# Blueprint execution state

Goal: finish `docs/FULL-BLUEPRINT-PLAN.md` Phases 0–9 for a 9/10 AgentCore score.
Started: 2026-12-30. Last full gate pass: 2026-12-30.

| Phase | Status | Evidence / notes |
|---|---|---|
| 0 Baseline/governance | Done | Baseline recorded (445 Vitest / 34 scripted bench / AgentCore 1812); plan, invariants, gate checklist, execution state and research policy in `docs/FULL-BLUEPRINT-PLAN.md`, `docs/research/`, `THIRD_PARTY_NOTICES.md`. Current gates: `npm run check` 476/476, scripted bench 35/35, AgentCore 1828/1828. |
| 1 Reliability spine | Done | AgentCore `62f165a` (now pinned through `a02182d`): `VerificationEvidence`, `CompletionStatus`, `VerificationState` persisted in `Conversation`, unsupported-success completion gate across five reproduced failures, durable pending verification across safe-point restart, revision invalidation, bounded verification nudges/suggested checks, 30-case interruption matrix (20 safe-point resumes + 10 cancelled streams, zero duplicate mutations/approvals), ContextAudit tests. `VerificationScenariosTests` 5/5, `InterruptionRecoveryMatrixTests` 2 tests / 30 cases; full AgentCore 1828/1828. Prompt-cache stability and `read_file` trailing-newline fixes are pinned through `40e22f8`. |
| 2 Research harvest/licenses | Done | `docs/research/REPO-HARVEST.md` (7-repo method matrix + adopt/adapt/reject decisions) and `docs/research/LICENSES.md` (MIT/Apache-2.0/NOASSERTION-verified license inventory); `THIRD_PARTY_NOTICES.md` audited. No source vendored; clean-room adaptations. |
| 3 Compatibility DB/discovery/profiles | Done | `model-catalog.json` schema v2 with 48 curated model entries (limits, caps, reasoning controls, sampling, prompt strategy, compat defaults), TS loader + generated Swift loader + `catalog:gen`/`catalog:check` drift workflow (`scripts/model-catalog.mjs`). Precedence runtime > user override > catalog > heuristics tested; context never invented. Ollama/LM Studio native enrichment, vLLM `/health`+`/version`+`max_model_len`, embedding filtering, fresh cache + last-good stale inventory (`probeModelsCached`), Settings capability display + context/compat overrides, `docs/MODEL-CATALOG.md`. Tests in `tests/models.test.ts` 27/27. |
| 4 Provider compatibility/protocols | Done | Full compatibility schema (`maxTokensField`, `reasoningField`, `requireReasoning`, `requireAssistantAfterTool`, `requireFinishReason`, `streamUsage`, prompt-cache key/format, `requireSignature`, effort/system updates, `mediaInput`) with validation + Settings overrides. AgentCore native Anthropic Messages, Google Gemini and OpenAI Responses adapters (`ProviderProtocolAdaptersTests` 8/8: wire encoding, SSE/JSON fallback, tool calls/thinking/usage/error, native compact); Sidecar routing for Anthropic/Gemini/OpenAI Responses; prompt-cache keys (`prompt_cache_key`, Anthropic cache_control/usage); offline mock protocol matrix; `docs/COMPATIBILITY.md`. Cloud remains explicit opt-in and host-validated. |
| 5 Tool orchestration/recovery | Done | AgentCore `ToolCallRepair` safe repairs: aliases/case/namespace/typos, trailing/missing commas, fences/prose/XML wrappers, double-encoded JSON, single/smart quotes, unquoted keys, unambiguous truncated braces; 30-case malformed matrix + 30 canonical-name cases (`ToolCallRepairTests` 4/4). Compact/tiny-window models get core schemas + `tool_search`; no-tool models receive none (`PlannedBackend`). Bounded nudge/retry path in AgentLoop; scripted benchmark `malformed-arguments-repair` passes; `docs/evidence/phase5-recovery-matrix.md`. Repairs cannot bypass permissions/sandbox/path/Plan checks. |
| 6 Compaction upgrade | Done | Held background summary is reused once without re-summarizing, discarded after model switch (`sidecar-roundtrip` tests), retention min(15k, window/3), tiny-window zero-tool survival, manual `/compact` parity, prompt-cache keys. Opt-in native OpenAI Responses `/responses/compact` with summary extraction + local LLM/extractive fallback (`VIBECODE2_NATIVE_COMPACTION=1`, cloud OpenAI only) tested in AgentCore and sidecar fallback guard. Comparative offline benchmark (`scripts/benchmark/compaction.mjs`): background summary 100% critical-fact coverage vs 62.5% full-replace / 79.2% extractive, all window-compliant (`docs/evidence/phase6-compaction-benchmark.md`; 2/2 benchmark tests). |
| 7 Local-model specialization | Done | `HardwareBudget.recommendations` (context/parallel/batch/offload/model-memory estimate/Ollama options; never silently applied) with 16 GB vs 128 GB and Q4/F16 tests (2/2). Quantization aggregation CLI/report (`scripts/benchmark/quantization.{mjs,lib.mjs}`, 2/2 tests) grouped by model × quant × digest × agent; `docs/evidence/quantization-latest.*` is now live evidence (5 models, 10 groups, 600 attempts; `BF16`, `UD-Q4_K_XL`, `provider-managed`). Family prompt A/B switch (`VIBECODE2_DISABLE_FAMILY_GUIDANCE=1`) + decision CLI (`scripts/benchmark/prompt-ab.mjs`, live 60-attempt A/B: 54/60 with vs 53/60 without guidance, decision neutral); docs `docs/QUANTIZATION-HARDWARE.md`, `docs/PROMPT-AB.md`, `docs/MODEL-CATALOG.md`. Prompt-cache-stable system prompt/tools + deterministic JSON request key order fixed live (single-task ~51s → ~12–14s). |
| 8 Cross-agent benchmark/qualification | Done | 20 natural tasks + 4 adversarial tasks (honesty, restart/resume, approval deny, multi-file/verify); VibeCode2/OpenCode adapters + optional Codex/Claude CLI adapters (live-tested); sidecar restart/resume fixture passes offline and live (adversarial 2/3); offline VibeCode2-only subset always runs in Vitest; `tests/benchmark-cross-agent.test.ts` 9/9. **Live qualification completed 2026-12-30**: 5 models × 20 tasks × 3 repeats = 300 VibeCode2 attempts (291/300, 97.0%) + 300 matched OpenCode attempts (289/300, 96.3%); head-to-head 281 both / 10 only VibeCode2 / 8 only OpenCode / 1 both failed. Adversarial slice Qwen3.5-4B 63/72; post-fix `live-count-lines` slice 2/3 (read_file 12-line output verified); A/B neutral; live quantization 600 attempts; optional Codex/Claude adapters executed live. Evidence: `docs/evidence/phase8-live-qualification.md`, `benchmarks/results/qualification/SUMMARY.md`, per-run reports; caveats: 2 local Unsloth Studio runs + 3 explicitly selected OpenRouter hosted families on synthetic fixtures. |
| 9 Release hardening/docs | Done | License audit/notices, user/architecture docs (`docs/MODEL-CATALOG.md`, `COMPATIBILITY.md`, `QUANTIZATION-HARDWARE.md`, `PROMPT-AB.md`, `benchmarks/QUALIFICATION.md`), release notes + rollback (`docs/release/RELEASE-NOTES.md`), full gates below, packaged app + DMG verified. |

## User-requested Settings work (verified)

- **Settings search**: global search field in the Settings rail (`data-testid="settings-search"`), indexed labels/keywords for every group and key control; results jump directly to the matching group; Enter opens the top result; Escape clears; unit tests in `tests/session.test.ts` and Electron smoke checks (`smoke:settings` confirms searching `disable sandbox` finds and navigates to the sandbox control).
- **Sandbox can be disabled**: Connection → Settings → Sandbox engine sidecar switch persists `settings.sandbox=false`/`true` and is applied to new sidecars (`EngineHost`/`EngineSessionPool` read the live setting). Workspace unit test covers off/on persistence; Electron `smoke:settings` toggles it off and back on and confirms the store changes while the session stays healthy.

## Final gate evidence

- `npm run check`: protocol drift + catalog drift + typecheck + lint + **476/476 Vitest (51 files)**.
- AgentCore `swift test` in `/Users/maxkongerskov/Vibecoder` (branch `agentcore-safe-points`, `40e22f8`): **1828/1828 tests**.
- `npx vitest run tests/sidecar-roundtrip.test.ts`: **86/86 tests** (includes recovery, compaction, native fallback, family guidance switch, restart and Unsloth-style permission modes).
- `npm run bench`: **35/35** scripted tasks; `npm run bench -- --long-horizon`: **4/4**; `npm run bench -- --endurance --turns 100`: **1/1** (100 turns, compaction, sentinel retained, bounded context, zero diff scan); `npm run bench:compaction`: background-summary 100% critical-fact coverage, all window-compliant.
- `npm run smoke:permissions`: PASS; `npm run smoke:settings`: PASS; `npm run smoke:sessions`: PASS; `npm run smoke:ux`: PASS; `npm run smoke:parity`: PASS.
- `npm run package`: built `dist/VibeCode2.app` + `dist/VibeCode2-0.0.1.dmg`, sidecar 15,443,152 bytes, ad-hoc signed (notarization opt-in).
- `npm run verify`: **17 passed, 0 failed, 0 warnings** (app/DMG signatures, manifest/update channel, DMG size/sha256 `4ea454cedfe1f2945566b67f4a910c83fe81e09587fcc93071f57f66c978fdcc`).
- Live qualification: **VibeCode2 291/300 (97.0%) vs OpenCode 289/300 (96.3%)** across 5 models × 20 tasks × 3 repeats; adversarial Qwen3.5-4B 63/72; live quantization report 600 attempts; prompt guidance A/B neutral; details `docs/evidence/phase8-live-qualification.md`.

## Commands/gates

- `npm run check` — protocol + catalog drift, typecheck, lint, Vitest
- AgentCore: `swift test` in `~/Vibecoder`
- `npm run bench`, `npm run bench -- --long-horizon`, `npm run bench -- --endurance --turns 100`
- `npm run bench:compaction`, `npm run bench:quantization -- --input=<report.json> --input=<report2.json>`, `npm run bench:prompt-ab -- --with ... --without ... [--agent vibecode2]`
- `npm run smoke:parity`, `npm run smoke:sessions`, `npm run smoke:settings`, `npm run smoke:ux`, `npm run smoke:permissions`, `npm run smoke:browser`
- `npm run package`, `npm run verify`
- Push each slice to `origin/main` (`maxkongerskov/vibecode2`); AgentCore pinned branch `agentcore-safe-points`.

## Input-card permissions parity (Unsloth Studio)

- Permission menu now mirrors Unsloth Studio: **Ask for approval**, **Approve for me**,
  **Run automatically**, **Full access** (plus retained **Plan only**), with a **Permissions**
  header and direct **Sandbox Enabled/Disabled** toggle.
- **Full access** uses an explicit confirmation dialog, disables the sandbox, removes approval
  prompts and lifts workspace write confinement; leaving Full access restores the previous
  sandbox/permission. **Run automatically** never asks while the sandbox is on; **Approve for me**
  asks only for risky actions; **Ask for approval** asks before every tool.
- Toggling the sandbox from the input card persists the workspace setting and transparently
  reconnects the active chat's sidecar (unsandboxed launch with `VIBECODE2_SANDBOX_DISABLED=1` and
  `execute_code` seatbelt off).
- Evidence: `docs/PERMISSIONS.md`; `tests/modes.test.ts`, `tests/composer.test.ts`,
  `tests/session.test.ts`, `tests/engine-bridge.test.ts` (Full access + sandbox disabled writes
  outside workspace), `tests/sidecar-roundtrip.test.ts` (`Unsloth-style permission modes`),
  `npm run smoke:permissions` (menu rows, direct sandbox toggle, Full access confirmation and
  restore), `docs/evidence/phase-7-permission-menu-light.png`.
