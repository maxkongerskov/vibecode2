# Full Astra blueprint execution plan

Status: **implemented — evidence and final gates in `docs/EXECUTION-STATE.md`**
Sources: Astra blueprint (`Astra.md` msg 320), Astra reliability addendum (`Astra.md` msg 360),
and the first-pass slices in `docs/OPENCODE-REUSE-PLAN.md`.

## 1. Goal

Build VibeCode2 into a world-class, genuinely model-agnostic coding agent by:

1. **Selectively reusing proven methods from open-source agent harnesses** instead of
   re-inventing them (with license compliance and attribution).
2. **Protecting the local-first architecture**: explicit cloud opt-in, existing permissions,
   sandboxing, privacy and independent engine ownership remain invariant.
3. **Making locally hosted models exceptionally capable**: capability detection, adaptive
   prompts/tool schemas, context engineering, recovery, verification, quantization-aware
   evaluation and hardware-aware configuration.
4. **Proving it with evidence**: every adopted method is benchmarked against its source or
   competitor under identical model, quantization, hardware, repository, task and budget.
5. **Reaching the reliability bar in Astra's 9/10 plan**: no unsupported success claims,
   durable verification state, verification invalidation, automatic verification and
   interruption recovery.

## 2. Invariants and definition of done

Every work item must satisfy:

- **Local-first by default**; no silent cloud calls; cloud providers remain explicit opt-in.
- **Permissions/sandbox authority unchanged**; repairs and model adaptation never bypass
  approval, path-confinement, Plan-mode refusal or Safe Mode.
- **Evidence-first claims**; an inspection, edit, build or test is only reported as done when
  the engine has supporting evidence.
- **License compliance**; copied/adapted code retains required notices (`THIRD_PARTY_NOTICES.md`)
  and each harvested method has a source/license decision record.
- **Definition of done for a capability**:
  1. Research note comparing the strongest existing implementations.
  2. Architecture decision + failure-mode analysis.
  3. Implementation adapted to AgentCore/VibeCode2 (not blind copy).
  4. Regression/unit/integration tests (including negative and safety cases).
  5. Benchmark against the original or competitor under identical conditions.
  6. Docs/evidence/provenance updated; checks, smokes, benchmark, package and verify pass.
  7. Commit locally and push to `origin/main` (`maxkongerskov/vibecode2`).

## 3. What already exists (baseline)

| Area | Current state | Remaining |
|---|---|---|
| Model discovery | Native Ollama (`/api/tags` + `/api/show`) and LM Studio (`/api/v1/models`, `/api/v0/models` fallback); embedding exclusion; metadata through IPC | vLLM/gateway discovery, refresh/cache policy, broader runtimes |
| Model profiles | Family/scale profiles, prompt guidance, metadata reasoning fallback, low-bit quantization guidance, static compatibility catalog | models.dev-style detailed per-model capability data, automatic reasoning/variant config, empirically tuned prompts |
| Provider compatibility | Core OpenAI wire quirks (max tokens field, stream usage, reasoning aliases/replay, tool ordering, finish reason), auto-profiles + explicit overrides | Prompt caching, Claude/Google native protocols, effort/system updates, retry/timeout/encoding matrix, UI editing |
| Tool handling | `supportsTools: false` schema suppression, alias/typo repair, tolerant JSON repair, unknown-tool hints | Adaptive tool schema selection for compact models, full recovery corpus, retry policies |
| Compaction | Background LLM summaries, 15k/⅓-window token retention, held-summary swap, synchronous fallback, extractive fail-open, benchmark task | Prompt-cache reuse, provider-native compaction, head-to-head quality benchmark, restart/model-switch edge cases |
| Local-model specialization | Compatibility catalog, low-bit metadata in bench configs, hardware-aware fallback context budgets | Quantization-aware benchmark matrix, hardware configuration/recommendations, maintained DB update workflow |
| Cross-agent benchmark | 20 live tasks, OpenCode adapter, isolated config, per-agent + head-to-head reports, mock integration test | Real live head-to-head runs, 300-attempt qualification, optional Codex/Claude adapters, CI integration |
| Reliability (Astra msg 360) | Structured first-pass verification mechanisms exist in AgentCore/bench, but the five reproduced unsupported-success cases are open | VerificationEvidence/CompletionStatus, evidence-based completion, persistent/invalidated verification, auto verification, 30-case interruption matrix, accounting calibration |
| Research harvest | OpenCode docs/methods studied; first-pass slices built | Systematic research of Codex, Hermes, Aider, Pi, Cline, Continue + license inventory + extraction/benchmark loop |

Existing UI/composer work (`9396e4e`, `3efda70`, `9cef4ad`) is complete and not part of the
remaining blueprint scope.

## 4. Execution plan

Durations below are **focused engineer-days** (one engineer/agent, 5-day working week),
with ranges. Parallelism and review gates are described in §5.

### Phase 0 — Baseline, governance and instrumentation (2 d: 1–3)

- Freeze scope and invariants; create the workstream board and decision log.
- Record baseline scorecards: `npm run check`, `npm run bench` (scripted 34 tasks),
  `--long-horizon`, `--endurance --turns 100`, smokes, package verify, current AgentCore tests.
- Define the benchmark report schema for capability + cross-agent + reliability metrics
  (completion accuracy, false-success claims, recovery, unnecessary tool calls, context loss,
  efficiency/cost, wall time).
- Define the review-gate checklist and license/attribution policy.
- **Deliverable:** approved plan, baseline snapshots, risk register, gate checklist.

### Phase 1 — Reliability spine from Astra's 9/10 plan (12 d: 10–14)

Highest priority: every supported model benefits from execution correctness, and Astra's five
reproduced failures must be closed before model-specific tuning.

1. **Verification evidence model** (AgentCore):
   - Introduce `VerificationEvidence` (tool call id, affected files, revision, check type,
     passed, timestamp) and `CompletionStatus` (`verified`, `partiallyVerified`, `unverified`,
     `failed`, `interrupted`, `blocked`).
   - Distinguish file-written vs file-inspected vs project-compiled vs tests-passed vs task-complete.
2. **Evidence-based completion gate**:
   - Detect unsupported “tests passed / all tests passed” claims when tool results do not
     support them, across the five reproduced scenarios (unrelated read after edit, read before
     edit in same batch, failed read + directory listing, ignored verification reminders,
     restart after write).
   - When possible run an authorized verification; otherwise produce an accurate unverified
     completion report (never fabricate success).
3. **Persistent execution state**:
   - Safe-point snapshots preserve outstanding verification requirements (files, revisions,
     required checks, last evidence) across restart.
4. **Verification invalidation**:
   - Any subsequent edit to affected files invalidates prior evidence for those files; revision
     counters make stale evidence impossible to reuse.
5. **Automatic verification selector**:
   - Engine chooses bounded, permitted verification (targeted re-read/diff, diagnostics,
     project build, relevant tests) respecting Plan/Ask/SafeMode/permission rules.
6. **Interruption recovery matrix**:
   - 30 forced interruption scenarios (safe point, mid-tool, approval wait, stream cancel,
     checkpoint failure, restart) with zero duplicate mutations, zero unintended approvals,
     explicit interrupted/blocked status; automated fault tests.
7. **Context accounting calibration**:
   - Provider-specific token/usage calibration; preserved verification/context state across
     compaction; ContextAudit assertions.

**Acceptance:** all five reproduced failure cases produce no unsupported success claim;
30/30 interruption cases pass; permission/sandbox tests unchanged; tests + evidence recorded.

### Phase 2 — Systematic research harvest + license inventory (5 d: 4–6)

- Clone/read pinned snapshots (in temp) of **OpenCode, OpenAI Codex, Hermes Agent, Aider, Pi,
  Cline, Continue**.
- Produce a method matrix for each capability: model profiles/capability detection, discovery,
  provider protocols/compatibility, context/compaction, tool orchestration/recovery, memory,
  skills, permissions, verification, benchmarking.
- Record license and component-level constraints per repo; legal-safe reuse decisions.
- Identify reusable algorithms/tests/regression cases and rank expected impact × effort.
- **Deliverables:** `docs/research/REPO-HARVEST.md`, `docs/research/LICENSES.md`,
  per-capability decision records (adopt / adapt / reject with rationale).

### Phase 3 — Compatibility database, discovery and detailed profiles (10 d: 8–11)

- **Versioned model compatibility database** (JSON + TS/Swift loaders):
  per-model/family limits (context/input/output), capabilities (tools/vision/reasoning),
  reasoning controls (toggle, effort levels, default, budget min/max), compatibility defaults,
  metadata source and catalog version.
- **Precedence:** runtime native metadata > user/model override > catalog > conservative
  heuristics; unknown models never invent a window.
- **Discovery expansion:** keep Ollama/LM Studio; add vLLM (`/health` + `/v1/models`) and
  other local runtime/gateway discovery (llama.cpp, EXO/oMLX/Unsloth as APIs permit);
  refresh/caching policy with last-good inventory during outages; exclude embeddings consistently.
- **Detailed capability profiles:** family/model prompt strategy, adaptive tool schema budget,
  reasoning effort defaults, sampling presets, context strategy (input cap vs context limit),
  quantization notes; automatic session configuration with user override.
- **Catalog maintenance workflow:** validation, fixtures for 30+ models, update script/manual
  import path, drift tests; no telemetry.
- **Deliverable:** catalog + discovery + profile integration; UI shows capabilities and lets
  users override; tests for precedence, embeddings, fixtures.

### Phase 4 — Provider compatibility and protocol adapters (15 d: 12–18)

- **Full compatibility schema** aligned with OpenCode's documented fields:
  `reasoningField`, `requireReasoning`, `maxTokensField`, `requireFinishReason`,
  `requireAssistantAfterTool`, `streamUsage`, prompt-cache key/format, `requireSignature`,
  `supportsEffortUpdates`, `supportsSystemUpdates`, `mediaInput`; precedence provider > model
  > variant; validation + Settings UI with safe defaults.
- **Protocol layer in AgentCore**:
  - OpenAI Chat Completions hardening (existing) + OpenAI Responses adapter.
  - Anthropic Messages adapter (thinking blocks/budgets, cache_control, tool format).
  - Google Gemini/Vertex adapter.
  - Keep local/custom OpenAI-compatible path as first-class and preserve exact base URLs/keys.
- **Prompt caching / compatibility behaviors**: cache markers, cache-key/retention, reasoning
  replay/empty fields, finish-reason strictness, assistant-after-tool insertion, stream usage
  fallbacks, retry/timeout/encoding settings where supported.
- **Unknown tool support**: capability-based advertisement per provider/runtime; no-tool models
  never receive tool schemas; compact models receive budgeted core schemas.
- **Test matrix:** local mock protocol servers for OpenAIChat/Responses, Anthropic, Google;
  golden transcripts; cloud calls only opt-in live tests.
- **Acceptance:** provider matrix passes offline; local-first/cloud opt-in and key handling
  remain secure; docs updated.

### Phase 5 — Tool orchestration and malformed tool-call recovery (8 d: 7–10)

- **Recovery corpus** (30+ malformed cases): aliases, case/hyphen/namespace variants, typos,
  trailing commas, code fences, single quotes, unquoted keys, double-encoded JSON, prose-wrapped
  JSON, truncated/partial arguments, XML/invoke, Hermes/tool_call, bare JSON/array, object
  arguments, missing/duplicate ids, parallel call buckets, empty arguments.
- **Adaptive tool schemas**: model/profile-driven schema selection/pruning; core-vs-extra tool
  policy; compact-model schema caps while keeping `tool_search` discoverability.
- **Recovery flow**: repair before dispatch, clear info events, bounded retry/nudge policy,
  unknown-tool suggestions, never bypass permission/auth/path checks.
- **Tests:** unit corpus + sidecar round-trip + safety negative cases (repair cannot escape
  workspace/approval rules).
- **Deliverable:** recovery matrix report + implementation; benchmark tasks for unknown-tool
  recovery and argument repair.

### Phase 6 — Context compaction upgrade and comparative benchmark (6.5 d: 5–8)

- **Summary cache reuse**: send full conversation for provider cache reuse; held background
  summary freshness/growth rules; cancellation; small-window policy; manual `/compact` parity.
- **Provider-native compaction evaluation** (OpenAI Responses where supported): opt-in,
  fallback to own summary when unavailable, never lose recent turns or local state.
- **Retention/trigger tuning**: ~15k or model-window fractions; keep recent verbatim; persisted
  boundaries across restart/model switch.
- **Compaction benchmark**: summary critical-fact retention, token/cost/latency reduction,
  context-window compliance; compare old extractive/FullReplace vs new background summary vs
  OpenCode-like reference on fixture + live tasks.
- **Acceptance:** tests for held/stale/cancelled summaries, native fallback, cross-restart;
  benchmark report added to scorecards.

### Phase 7 — Local-model specialization (8.5 d: 7–11)

- **Quantization-aware evaluation**: metadata (quantization, digest, params, context) recorded;
  evaluation grouped by quantization; tasks for tool-arg fidelity, multi-file edits, long
  context, recovery; compare Q4/Q5/Q8/MLX/GGUF variants available locally; report evidence.
- **Hardware-aware inference configuration**: expand CPU/unified-memory detection into
  recommended/applyable runtime settings (context, parallel, batch, load options) where APIs
  allow; explicit user opt-in; safe fallback budgets; never mutate server config silently.
- **Compatibility DB maintenance**: update/override workflow, local-only learned failure
  adjustments (no telemetry), drift/version checks.
- **Family-specific prompting**: empirically validate guidance via A/B benchmark fixtures;
  remove guidance that does not improve outcomes.
- **Acceptance:** hardware config tests, quantization report, maintained catalog workflow;
  no secrets/telemetry.

### Phase 8 — Cross-agent benchmark and 300-attempt qualification (8.5 eng d: 7–10 + compute)

- Finalize **20 natural tasks** (done) + add required adversarial tasks: false-success claims,
  interruption/restart, safety/approval, multi-file/long-horizon.
- Adapters: VibeCode2, OpenCode (done); add optional Codex and Claude Code CLI adapters when
  available, same fixtures/prompt/verifier/timeout/budget/repo/model/quantization.
- **Qualification run:** 5 substantially different models × 20 tasks × 3 repeats = 300
  independently graded attempts for VibeCode2 AgentCore; same tasks/repeats for OpenCode
  comparator (and other adapters when available).
- Metrics: completion accuracy, false-success claims, recovery, unnecessary tool calls,
  context loss, efficiency/cost, wall time; reports with failure breakdown and reproducibility
  metadata (hardware, model digest, quantization, config, code revision).
- Wire an **offline deterministic subset** into normal checks; live qualification stays
  opt-in/background and never runs implicitly.
- Review results; improve whichever implementation performs worse; re-run affected slices.

**Acceptance:** complete reproducible scorecards, no secret leakage, `npm run bench` fast
offline subset green, cross-agent README/docs updated.

### Phase 9 — Release hardening, docs, license audit and final review (4 d: 3–5)

- Full license/notice audit for all adapted methods; update `THIRD_PARTY_NOTICES.md` and
  provenance docs.
- Architecture/interface docs, user docs (models/compatibility/benchmarks), Astra.md auto-log.
- Full gate suite: `npm run check`, AgentCore tests, scripted/long/endurance benches, smokes,
  package, verify; dirty-tree/status checks.
- Release notes + rollback plan; notarization remains opt-in; no claim beyond verified evidence.
- **Final review gate** with evidence pack.

## 5. Review gates and dependencies

- **Gate A (now):** plan approval; no scaffolding before this.
- **Gate B (after Phase 1):** reliability evidence + five failure cases + 30 interruption matrix.
- **Gate C (after Phase 3):** catalog/discovery/profile fixtures + precedence tests.
- **Gate D (after Phase 4):** offline provider protocol matrix + compatibility UI.
- **Gate E (after Phase 5–6):** recovery corpus + compaction benchmark.
- **Gate F (after Phase 7–8):** quantization report + full cross-agent qualification report.
- **Gate G (after Phase 9):** release evidence and final audit.

Critical path: `1 → 3 → 4 → 5 → 6 → 7 → 8 → 9`; Phase 2 research runs parallel to 1 where
possible; Phase 7 evaluation can begin once Phase 5/6 benchmark harness is stable.

## 6. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Dedicated provider protocols balloon scope | Start with offline protocol fixtures; reuse documented compatibility contracts; keep OpenAI-compatible local path intact; phase adapters independently |
| Live benchmark cost/runtime (300+ attempts) | Run in background, parallelize model servers where hardware allows, record exact budgets, checkpoint results, keep offline subset in CI |
| AgentCore changes destabilize existing harness | Additive APIs + feature flags; preserve existing tests; commit/pin each AgentCore change with VibeCode2 pin update; gate each phase |
| License/attribution risk from copying methods | Phase 2 license inventory; decision records; retain notices; prefer clean-room adaptation unless license explicitly permits |
| Model catalog staleness/inaccuracy | Runtime metadata precedence; versioned catalog; fixture validation; no invented unknown limits |
| Verification gates break weak local models | Fail-open to extractive summary; evidence gate reports accurate unverified state rather than blocking work; extensive mocking/model tests |
| Scope drift into UI/cloud features | Invariants in §2; defer UI/cloud beyond required feature surfaces; review gates enforce scope |

## 7. Effort and duration estimate (revised — reuse-first, agent-led)

The earlier 64–96 engineer-day figure assumed clean-room reimplementation by one engineer. That
is the wrong model: OpenCode is MIT-licensed, its documented compatibility/capability/compaction
methods and parts of its code can be selectively adapted with attribution, and research/benchmark
runs can execute in parallel workers. Direct reuse removes most of Phases 3–6’s invention cost.

| Phase | Focused agent-days (reuse-first) |
|---|---:|
| 0 Baseline/governance | 0.5 |
| 1 Reliability spine (Astra 9/10) | 3–5 |
| 2 Research harvest/licenses | 1–2 |
| 3 Compatibility DB/discovery/profiles | 2–3 |
| 4 Provider compatibility/protocols (adapt OpenCode) | 4–6 |
| 5 Tool orchestration/recovery (adapt existing parsers) | 2–3 |
| 6 Compaction upgrade/benchmark | 1.5–3 |
| 7 Local-model specialization | 2–4 |
| 8 Cross-agent benchmark/qualification | 2–3 + background compute |
| 9 Release hardening/docs | 1 |
| **Total active engineering** | **~19–30 focused agent-days** |

**Calendar estimate**
- One agent working sequentially: **~4–6 working weeks** (because of review gates and verification
  loops, not raw coding time).
- Agent-led with parallel research/benchmark workers and fast gate reviews: **~2–3 calendar
  weeks** end-to-end; aggressive best case **~10–15 working days** for implementation plus
  revision passes.
- **Live qualification compute:** ~30–80 machine-hours for 300-attempt runs (VibeCode2 + OpenCode),
  which runs in the background/off-hours during Phases 6–8 and does not block coding.
- Buffer: +20–30% for dedicated Anthropic/Google protocol edge cases and real-model findings.
- Much of the savings comes from copying/adapting OpenCode’s already-proven MIT methods with
  attribution instead of re-deriving provider compatibility, model capability handling and
  compaction design from scratch.

## 8. Out of scope / explicit non-goals

- Embedding OpenCode as the entire engine (evaluated only as an optional strategy, not the plan).
- Telemetry, cloud account infrastructure, hosted model subscriptions, or silent network calls.
- UI redesign beyond capability/benchmark surfaces needed by this plan.
- Notarization/Developer ID credentials and full transitive dependency legal audit beyond the
  adapted-method license inventory (tracked separately).
- Guaranteeing a numeric score (e.g. 9/10); the plan targets measurable acceptance criteria and
  independent qualification instead.

## 9. Immediate next step after approval

Scaffold Phase 0 + Phase 1 only: freeze baseline scorecards, create the workstream/decision
records, then implement `VerificationEvidence` / `CompletionStatus` and the five reproduced
failure tests first. No parallel workstream starts until Gate A approval.
