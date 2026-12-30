# Astra.md — Principal Harness Review & Working Backlog

Source: max-effort principal-engineer QA pass (2026-12-30), VibeCode2 `27db0d2`, AgentCore `16d8a8c`.
The full original report is preserved below unchanged. Update checkboxes as work lands. Current AgentCore pin: `29686cd` (safe-point resume + checkpoint persistence outcomes).

## Architecture audit follow-up (2026-12-30)
- [x] `ARCHITECTURE.md` created as authoritative technical architecture (local-first, provider-independent topology, ownership, provider/model/harness/policy separation, privacy boundaries, permanent constraints, status model, decision log, engine pin/upgrade contract).
- [x] `DIRECTION.md`, `PLAN.md`, `ASSETS.md`, `docs/GOLDEN-NUGGETS-PLAN.md`, `docs/AGENT-HARNESS-PLAYBOOK.md` and `README.md` aligned to local-first + explicit cloud opt-in; historical build phases separated from active roadmap.
- [x] UI/source copy corrected: Workspace store copy no longer claims "Nothing leaves this machine"; settings cloud hint and Sidecar comments now describe local-first with explicit opt-in.
- [x] Cloud revocation applies to already-open chats: engine IPC refuses `user.message`/`user.steer`/model-only `model.set` on a cloud chat after access is disabled, while close stays allowed (`tests/engine-ipc.test.ts`).
- [ ] First local→cloud conversation transition disclosure/confirmation.
- [ ] OS-backed credential storage and mandatory HTTPS for cloud endpoints target hardening.

## Decision needed first (Astra defaults adopted pending user override)
- [x] Interruption contract: **confirmed-effect resumption with explicit review of uncertain effects** (boundary journal records effect hashes and reconciles unfinished turns; automatic replay stays out of scope).
- [x] Target: **supervised desktop autonomy**.
- [x] ACP journal retention: bounded to 2,000 events per chat with explicit `reset`/`prunedThrough` metadata, plus deletion when the chat is deleted.
- [x] Qualification bar: **target-specific parity** (held-out tasks, repeats, independent grading; no self-graded percentages).

## P0 — Immediate trust fixes
- [x] **ACP decision mapping:** typed approval/patch decision boundary; `deny` and patch-only/approval-only values are rejected in `WorkspaceShell.tsx` (`remote-decision.ts`), so a patch `deny` can never become `acceptAll` (tested in `tests/remote-decision.test.ts`).
- [x] **ACP settlement acknowledgement:** `session/approval` now waits for the renderer to validate the live block and reply after `approval.settled`/`patch.settled` (`controller.ts` `approveAndWait`/`approvePatchAndWait`), returning `{delivered:true, settled:true}` only on engine settlement or a JSON-RPC error on invalid/stale decisions (tests: `remote-api`, `session`, `remote-decision`).
- [x] **Independent cloud opt-in enforcement:** `engine:probe`, `engine:start`, and `model.set` independently refuse cloud kinds unless `workspace-ipc.allowCloudProviders()` is true (`engine-ipc.ts`, `workspace-ipc.ts`, `main/index.ts`; tested in `tests/engine-ipc.test.ts`).

## Phase 0 — Trust
- [x] Typed end-to-end turn outcomes; only clean `stop` becomes Done/`end_turn`; caps map to `max_turn_requests`, length to `max_tokens`, errors/timeouts/unknown to non-success (`instrument.ts`, `remote-outcome.ts`, `WorkspaceShell.tsx`, `remote-ipc.ts`; tests `instrument`, `remote-outcome`).
- [x] Surface persistence failures: workspace store/session/settings/modes write failures return false and surface `saveError`; partial checkpoint restore reports failed paths, returns an error, and stays retryable (`workspace.ts`, `workspace-ipc.ts`, `projects/store.ts`, `CheckpointHistory.swift`, `Sidecar.swift`; tests `workspace`, `sidecar-roundtrip`). Note: AgentCore's internal `CheckpointStore` still swallows some writes upstream.
- [x] **Typed turn outcome end-to-end:** `TurnOutcome` enum + optional `turn.finished.outcome` in `protocol/v0` (TS/Swift regenerated); sidecar emits it from the canonical classifier; instrument consumes typed outcome with legacy fallback; ACP maps caps/length/errors/timeouts away from `end_turn`; fixtures refrozen. Approved-edit receipts are journaled with hashes (T1/T3 covered; T2 restart resume remains blocked by AgentCore).
- [x] **Safe-point resume path:** AgentCore `safePointHandler` + `resume(conversation:)` (pin `29686cd`); sidecar persists full snapshots at iteration boundaries and resumes via new `turn.resume` protocol request without replaying completed work or duplicating the user message (tested in `sidecar-roundtrip` + `SafePointResumeTests`).
- [ ] **Full interruption matrix (T2):** kill before dispatch/after write/before receipt/at approval/during verification across process restart; safe-point resume covers the boundary path and journal reconciliation covers receipts, but the 30-interruption matrix remains future work.
- [x] **Transcript remount regression:** turn-group key was derived from the group's last index, remounting all blocks as a turn grew; now keyed by stable group start — `npm run smoke:ux` → **PASS** with `added:0 removed:0 remounted:0` (accessibility/UI qualification).

## Phase 1 — Recoverability
- [x] **Effect receipts and reconciliation:** `TurnJournal.swift` writes append-only per-turn JSONL (start, tool start/result with post-write SHA-256, approvals, patch request/settle, context compaction, typed finish); session start reconciles unfinished files with explicit `turn.interrupted` and per-effect `match`/`diverged`/`missing` status; truncated-tail tolerant; tested in `sidecar-roundtrip`.
- [x] **AgentCore resumable safe points/turn state:** `AgentLoop.Configuration.safePointHandler`, `AgentLoop.resume(conversation:)`, snapshot persistence and sidecar `turn.resume` tested (`29686cd`); automatic mutation replay explicitly rejected.
- [x] **Checkpoint outcomes/partial restore reporting:** partial checkpoint restore returns an error, reports failed paths, and remains retryable (`CheckpointHistory.swift`, `Sidecar.swift`).
- [x] **AgentCore CheckpointStore write failures:** typed `CheckpointPersistenceStatus` primary/mirror outcome; ToolRegistry refuses a mutation if the pre-write snapshot cannot be persisted; tested (`SafePointResumeTests`, `29686cd`).
- [x] **Migration fixtures for old store files:** archived v1 settings/sessions/permissions/blocked fixture loads with safe defaults and leaves originals untouched (`tests/projects.test.ts`).
- [x] **Concurrent writer / read-only full IPC fault fixtures:** `tests/workspace-ipc-fault.test.ts` exercises read-only settings/modes writes returning false and recovery; `tests/projects.test.ts` exercises interleaved writers leaving valid JSON and no temp files; checkpoint partial failure covered.

## Phase 2 — Context
- [x] **Final-wire instrumentation:** `ContextAudit.swift` records per-request system/schema/history tokens, output reserve, tool/message counts, over-budget and `impossibleBudget` when `VIBECODE2_CONTEXT_AUDIT` is set; tiny-window fallback no longer fails silently.
- [ ] **Single accounting contract:** unify AgentCore estimator and sidecar planner math behind one measured wire-contract matrix (T4).
- [ ] **Revisit planner wrappers / call-budget cancellation** after engine integration.
- [ ] **Calibrated provider budgets/tokenizer measurements:** real tokenizer/model measurements and explicit impossible-budget user outcome.

## Phase 3 — Qualification
- [x] **LSP stale/unversioned suppression:** only diagnostics whose published version matches the requested document version are accepted; stale unversioned fixture added.
- [x] **ACP journal retention:** bounded 2,000 events/session with reset metadata and delete-on-chat-delete; tested in `tests/acp-events.test.ts`.
- [x] **Single-instance ownership:** Electron single-instance lock + second-instance focus in `src/main/index.ts` (smokes exempt).
- [x] **Docs/claim corrections:** README local-first/cloud opt-in wording, `docs/PLUGINS.md` executable-tool contract, `docs/AGENT-HARNESS-PLAYBOOK.md` status/missing-list updates.
- [x] **Test-flakiness cleanup:** full suite rerun twice clean; LSP/workspace timeouts from prior run covered by focused reruns.
- [x] **Sustained 100-turn endurance fixture:** `npm run bench -- --endurance --turns 100` passes 100 turns / 200 steps with repeated compaction, retained sentinel, bounded context, exact diff and zero tool errors (`scripts/benchmark/long-horizon.mjs`, `tests/benchmark-long.test.ts`).
- [x] **Realistic multi-file repair task:** seeded `src/math.js` + `src/app.js` + `spec.txt` long-horizon task with recovery, edit, verification, diff and exact final output (`npm run bench -- --long-horizon` → **4/4**).
- [ ] **Ambiguous-requirements tasks and long-horizon provider replay matrix** (current long/endurance tasks are scripted operator substitutions).
- [x] **Live scorecard metadata (partial):** benchmark JSON/Markdown reports now include environment (OS/release/arch/CPU/memory/Node/sidecar) and live configuration (timeout/context/params/key presence).
- [x] **Wire budget matrix tests:** final-wire audit verified at 1.2k (impossible-budget fallback), 8k and 32k windows with long history; tool presets and bounded input/output reserve checked (`sidecar-roundtrip`).
- [x] **Reproducible repeated-scorecard protocol:** live runner supports `--repeats`/`VIBECODE2_BENCH_REPEATS`, optional model-digest metadata (`--model-digest`), environment + configuration capture in JSON/Markdown, and per-attempt results (`scripts/benchmark/live-config.mjs`, `run.mjs`; tests `benchmark-live`).
- [ ] **Qualification gates/rollback/kill conditions and independent grading audit** beyond existing task verifiers.
- [x] **Provenance documentation note:** `THIRD_PARTY_NOTICES.md` records bundled dependency provenance via lockfile and direct dependency license families.
- [x] **Accessibility/UX regression qualification:** `npm run smoke:ux` passes all 33 checks after fixing turn-group remount identity.
- [ ] **Remaining specific gaps:** evidence-backed completion contract, process-tree cleanup after abrupt parent exit, full transitive license reconciliation, notarization/rollback, hardware qualification.

## Explicit do-not-build list
- Another orchestrator, more provider brands, plugin marketplace, automatic cloud fallback, another summarizer, autonomous mutation replay, larger activity dashboard, more arithmetic benchmark variants.

---

# VibeCode2 — Principal harness architecture review

**Review scope:** VibeCode2 `27db0d2` · AgentCore `16d8a8c` · read-only inspection, existing test evidence and an offline Swift serialization probe. No repository edits, packaging, external requests or live inference.

## Decision memo

### Thesis

**VibeCode2 is currently limited by fragmented ownership of execution state; the highest-leverage move is to establish one recoverable, evidence-bearing turn contract in AgentCore; we will know it worked when a real coding task survives interruption, context pressure and provider changes without repeating mutations, losing approvals or falsely reporting success.**

### Executive verdict

VibeCode2 has a credible desktop harness, substantial real tool integration and unusually good deterministic regression infrastructure. Its strongest evidence establishes **mechanical correctness under controlled conditions**. Reliable autonomous task completion under adverse conditions remains unqualified.

The previous QA was directionally right. Two findings deserve downgrading: reconnect history retention and ACP event replay have materially improved. Neither now warrants another standalone implementation sprint. Interrupted execution, outcome accuracy and durability remain structural problems.

**Five highest-priority failure scenarios:**

| Priority | Scenario | Evidence |
|---|---|---|
| P0 | An ACP patch receives `deny`, but the renderer translates every decision except `rejectAll` into `acceptAll`. | `remote-ipc.ts:624–637`; `WorkspaceShell.tsx:566–581` |
| P0 | Cloud preference is disabled, but a previously selected cloud configuration reaches engine IPC without an independent opt-in check. | `workspace.ts:334,449–481`; `engine-ipc.ts:98–123,154`; `LocalBackend.swift:101–141` |
| P1 | A successful mutation survives a crash while the corresponding execution receipt does not; retry can repeat its effect. | `AgentLoop.swift:243–301,1550`; `Sidecar.swift:770–786` |
| P1 | A checkpoint or conversation write fails silently, leaving the desk apparently current and rollback potentially unavailable. | `CheckpointStore.swift:493–503`; `workspace.ts:1050–1073` |
| P1 | A budget stop, backend error or timeout becomes Done or ACP `end_turn`. | `instrument.ts:288–303`; `WorkspaceShell.tsx:457–474`; `remote-ipc.ts:506–528,918–919` |

The first two findings require immediate defensive regression tests. They are source-level findings; I did not exercise a live cloud endpoint or transmit a remote decision.

### Recommended bet and rejected alternatives

| Roadmap | Quality gain | Effort / first signal | Reversibility | Principal dependency / risk |
|---|---|---|---|---|
| **A. Execution integrity and recovery** | Very high | 4–8 weeks / 3–5 days | Medium | AgentCore contract; excessive journaling complexity |
| B. Context and model-efficiency optimization | High, especially small models | 2–4 weeks / 2 days | High | Representative tokenizer/model measurements; optimizing proxies |
| C. Provider and product breadth | Moderate, uncertain | 3–6 weeks / 1 week | High | More compatibility surfaces and unqualified integrations |

These are planning estimates. **Choose A**, with safety fixes and measurement work immediately in parallel. B becomes the next investment if field evidence identifies context pressure as the dominant failure source.

**Do not build yet:** another orchestrator, more provider brands, a plugin marketplace, automatic cloud fallback, another summarizer, autonomous mutation replay, a larger activity dashboard, or a larger fleet of arithmetic benchmark variants.

### Dependency-ordered roadmap

| Phase | Deliverable | Exit gate |
|---|---|---|
| 0 — Trust | Typed decisions, independently enforced cloud opt-in, truthful terminal outcomes, surfaced persistence failures | Zero incorrect decisions or false-success outcomes across the failure matrix |
| 1 — Recoverability | AgentCore resumable safe points, effect receipts, checkpoint outcomes; sidecar persistence | 30 forced interruptions across defined boundaries; zero duplicate mutations or unintended approvals |
| 2 — Context | Single accounting contract, final-wire instrumentation, calibrated provider budgets | Measured overhead and bounded error; no silently impossible requests on qualification fixtures |
| 3 — Qualification | Held-out realistic repairs, sustained sessions, provider replay matrix, release migration | Independent checks pass; reproducible comparative evidence, including failures and costs |

### Top eight handoff tests

These are **proposed acceptance runs**. Existing commands are identified; new fixture names specify tests to add before invoking the corresponding filters. Each runs offline with scratch workspaces and mock endpoints unless explicitly agreed otherwise.

| ID | Command / fixture | Required signal | Timebox |
|---|---|---|---|
| T1 | `npx vitest run tests/remote-api.test.ts tests/session.test.ts -t 'decision matrix'` — every decision × approval/patch × stale/live ID | Invalid combinations rejected; deny never mutates; acknowledgement follows engine settlement | 30 min |
| T2 | `npx vitest run tests/sidecar-roundtrip.test.ts -t 'interruption matrix'` — kill before dispatch, after write, before receipt, at approval, during verification | One effect, one user message, recoverable or explicitly uncertain state | 2 h |
| T3 | `npx vitest run tests/workspace.test.ts tests/remote-api.test.ts -t 'persistence faults'` — failed rename, read-only store, stale backup, concurrent writer | No acknowledged lost save; retry succeeds; no corrupted history | 1 h |
| T4 | `npx vitest run tests/sidecar-roundtrip.test.ts -t 'wire budget matrix'` — 1.2k/8k/32k windows, images, 32 schemas, two compactions | Measured final payload, paired calls, preserved sentinel facts, explicit impossible-budget outcome | 1 h |
| T5 | `npx vitest run tests/session.test.ts tests/sidecar-roundtrip.test.ts -t 'portable history'` plus golden local/cloud-compatible request fixtures | Stable IDs, boundary and mode; opt-out results in zero cloud transport attempts | 45 min |
| T6 | `npx vitest run tests/remote-api.test.ts` plus two-reader/restart/slow-reader fixture | Exclusive cursors, no missing committed event, independent fork, truthful cancel, deterministic deduplication | 45 min |
| T7 | `npm run smoke:parity` plus denied patch, failed verification and restart fixture using an existing installed build | UI, filesystem, ACP and restored history agree on every outcome | 1 h |
| T8 | `npm run bench` and `npm run bench -- --long-horizon` plus a 100-turn seeded endurance fixture | Existing 33+3 preserved; bounded resource growth; repeated compaction retains facts and final exact diff | 2 h |

### Falsifiers

Change the investment priority if: (1) interruption injection already achieves reliable no-repeat recovery; (2) measured context loss explains most failed realistic repairs; (3) stronger models remove failures while harness traces remain identical; (4) users overwhelmingly complete short, supervised single-turn tasks; or (5) recovery instrumentation materially delays ordinary local execution. Require traces and independent task outcomes for each conclusion.

### Missing question

**What promises does VibeCode2 make about a user's filesystem after an interrupted operation?** This determines the recovery model, approval semantics, storage guarantees, UX vocabulary and release bar. Resolve this before designing a general journal.

---

## Detailed assessment — all 60 questions

Evidence below uses filenames relative to the two reviewed repositories. `AgentLoop`, `ChatLoop`, `CheckpointStore` and backend encoders refer to pinned AgentCore. T1–T8 refer to the acceptance fixtures above. Where empirical evidence is absent, recommended defaults are conservative.

### 1. Executive judgment and strategy

**1. Thesis.** The sidecar publishes history near completion, approval continuations live in memory, and renderer persistence follows separately. A single durable execution identity would connect these independently fallible layers. `Sidecar.swift:763–793`; `InteractionDesk.swift:7–8`; `workspace.ts:981–1006`. **Gap**

**2. Codex-class target.** Require five behaviors: understand an unfamiliar repository; produce bounded correct changes; verify independently; recover safely; communicate truthful progress and permission boundaries. Choose between supervised desktop autonomy and unattended cloud-style autonomy. Recommend supervised desktop autonomy; omit cloud-first execution, sprawling agent dashboards and speculative background actions. `README.md:3–26`; T2/T7. **Needs-your-decision**

**3. Binding constraint.** `AgentLoop.run` appends the user message; `dispatchOne` is private; approval continuation removal is process-local. Restarting the loop cannot distinguish an unfinished request from a completed external effect. More tools enlarge this uncertainty. `AgentLoop.swift:243–301,1550`; `InteractionDesk.swift:27–65`. **Gap**

**4. Self-deception.** The 33 tasks script model decisions; long-horizon scripts prescribe repair and recovery; packaged parity uses a mock; session provider tests use `FakeBridge`. These qualify integration, not autonomous reasoning. `long-horizon.mjs:18–37`; `smoke-parity.mjs:94,163–173`; `session.test.ts:44–59,578–624`. **Partial**

**5. Delete or fold.** Fold renderer polling and text-based remote completion into typed turn outcomes; consolidate duplicate restore logic and context estimators. Preserve independent safety enforcement. `WorkspaceShell.tsx:457–474`; `CheckpointHistory.swift:130–174`; `CheckpointStore.swift:347–409`; `run.mjs:80–95`. **Partial**

**6. Roadmaps.** A addresses irreversible failures, B lowers operating cost, C increases addressable integrations. Choose A with a five-day stop/go review using T1–T3 and the falsifiers above; planning estimates require owner confirmation. **Needs-your-decision**

### 2. System flow and state ownership

**7. Coding-task trace.** Renderer sends → engine host starts → sidecar snapshots → AgentCore dispatches reads/edits → desk authorizes verification → compaction updates conversation → workspace saves. `controller.ts:694–719`; `host.ts:194`; `Sidecar.swift:599–640,763–912`; `DeskTools.swift:108–168`; `workspace.ts:1021–1073`. Parity proves execute/restore through ACP, not this entire sequence. `parity-smoke.ts:111–145`. **Partial**

**8. Ownership conflicts.** AgentCore owns conversation; renderer independently interprets completion; workspace and ACP separately persist projections. A successful write followed by renderer death creates conflicting records. `Sidecar.swift:778–793`; `instrument.ts:288–303`; `remote-ipc.ts:497–512`; `workspace.ts:1050–1073`. **Gap**

**9. Alternate routes.** Interactive follow-ups queue; remote follow-ups steer; ACP reconstructs events from blocks; bots receive text; benchmarks directly drive NDJSON. Cancellation and failure semantics therefore differ. `controller.ts:694–708`; `WorkspaceShell.tsx:345–474`; `remote-ipc.ts:917–922`; `run.mjs:146–172`. **Partial**

**10. UI truthfulness.** Cancellation freezes the clock immediately; approvals and answers update before acknowledgement; unrecognized finish reasons become Done. UX smoke covers successful transitions. `controller.ts:749–773`; `instrument.ts:133–139,288–303`; `ux-smoke.ts:191–223`. T1/T7 should exercise rejected acknowledgements. **Gap**

**11. Failure ownership.** Tool: registry and desk guard; backend: loop retry/error; approval: continuation desk; user messaging: renderer; storage: workspace. Fixtures: repeated failed MCP call, upstream failure, unknown approval ID, failed save. `DeskTools.swift:300–303`; `AgentLoop.swift:282–284,858–864`; `sidecar-roundtrip.test.ts:352,685`; `mcp-safety.test.ts:145`; T3. **Partial**

**12. Golden demo.** Scratch Git repo containing `math.js` with subtraction and `math.test.js` asserting `19+23===42`. Read, reproduce failing test, approve edit, compact, restart, approve `node --test`, review one-file diff, restore. Require one approval/effect, green independent test, correct resumed history and clean rollback. Extend T7; 60 minutes; default supervised. **Gap**

### 3. Engine boundary and context engineering

**13. AgentCore contract.** Useful existing primitives include structured messages, tool dispatch, batches, grounding, compaction and checkpoints. Missing resumable dispatch, durable checkpoint results and a closed terminal-outcome contract. `AgentLoop.swift:383–397,653–659,969–1008,1550,1752–1784`; `CheckpointStore.swift:493–503`. **Partial**

**14. Target split.** AgentCore owns turn state, dispatch, effect classification, recovery and accounting; sidecar owns desktop policy, process adapters and serialization; main owns durable app storage, credentials and transports; renderer owns presentation and user intent. Migrate behind existing protocol adapters. `Sidecar.swift:810–912`; `engine-ipc.ts:96–155`; `controller.ts:758–773`. **Partial**

**15. Dependency order.** First expose engine safe points, resumable state and checkpoint outcomes. In parallel fix decisions, IPC privacy, terminal propagation and fault fixtures. Revisit planner wrappers and call-budget cancellation after engine integration. `PlannedBackend.swift:75–93`; `AgentLoop.swift:243,1550`; T1–T4. **Gap**

**16. Accounting accuracy.** Offline Swift probe using built `AgentCore.o`: 1,000-character system plus user serialized to **1,065 bytes**; 32 reconstructed OpenAI function schemas added **5,879 bytes**; full body **7,114 bytes**. Engine estimated 259 message tokens and planner 1,536 schema tokens; benchmark fallback sees approximately 266 message-only tokens. Byte measurements cannot establish tokenizer accuracy. Images use base64/16, schemas bytes/4+10, reserve separately. `ChatLoop.swift:326–346`; `PlannedBackend.swift:42–69`; `run.mjs:80–95`. T4; default conservative margins. **Partial**

**17. Compaction.** All three committed runs dropped 11 messages once; first trace rises **4,796→6,119** immediately across compaction. Grading checks that a drop happened, without requiring savings or factual retention. Tiny-window fallback explicitly permits overflow. `long-horizon.json:54–66,99–112,145–159`; `long-horizon.mjs:73–74`; `PlannedBackend.swift:61–66`; `sidecar-roundtrip.test.ts:2093–2118`. **Partial**

**18. Efficiency.** Record per-request system/schema/history/image tokens, cached input, output, reserve, retries, retained facts, elapsed time and cost per independently successful task. Current benchmark uses peak usage or message characters. `run.mjs:80–95,426`; `OpenAICompatibleClient.swift:509–525`. T4; default report unavailable cost explicitly. **Gap**

### 4. Recovery, durability and persistence

**19. Interrupted resume.** Persist turn ID, input identity, active boundary, iteration, ordered pending calls, completed receipts, permission state, verification evidence, remaining budgets and continuation cursor. Expose `suspend`/`resume` at safe boundaries. Options: conservative boundary restart or full instruction-level replay. Recommend boundary restart. `AgentLoop.swift:282–301,383–397,1550`; `InteractionDesk.swift:7–8`. **Needs-your-decision**

**20. Mid-tool restart.** Process exit destroys continuations; a committed filesystem mutation may remain. Require stable effect IDs, pre/post fingerprints and reconciliation; arbitrary shell/plugin side effects with uncertain status require explicit review. `InteractionDesk.swift:69–87`; `PluginProcess.swift:32–36`; T2. **Gap**

**21. Checkpoints.** Honest promise: best-effort rollback of captured eligible files. Encoding and both atomic writes swallow errors; sidecar restore can mark restored despite individual failures. Expose primary/mirror status and partial restore. `CheckpointStore.swift:285–297,493–503`; `CheckpointHistory.swift:164–174`. **Gap**

**22. Crash consistency.** Workspace uses temporary rename but parse failure becomes absent data; session metadata and conversation are separate writes. ACP has SQLite row atomicity; audit JSONL writes body/newline separately. T3 must cover truncated tails and competing writers. `store.ts:43–58`; `workspace-ipc.ts:266–269`; `acp-events.ts:18–32`; `CuaProxy.swift:599–600`. **Partial**

**23. Migration.** Store v1 and defensive validation exist; explicit multi-version migration and rollback evidence is insufficient. Fixture: archived v1 store plus malformed optional fields, old plugin, rules and checkpoint; `npx vitest run tests/projects.test.ts -t 'upgrade matrix'` — proposed, 60 min; preserve originals and reject unsafe defaults. `store.ts:41`; `validate.ts:257–259,286–293`. **Gap**

**24. Session continuity.** Prior reconnect loss is substantially fixed: retained history, deferred switching and paired-call validation. Remaining risks include optimistic review settlement, project-mode versus chat-mode precedence, rejected incomplete tool histories and stale restored review IDs. `controller.ts:470–496,758–773`; `PortableHistory.swift:17–35`; `session.test.ts:578–624`; `sidecar-roundtrip.test.ts:1627–1658`. **Partial**

### 5. Verification, tools and extensibility

**25. Diagnostics.** Versioned before/after filtering and crash fallback are credible; unversioned diagnostics are accepted as current, only eight paths are considered, and configuration depends on host environment. Add stale unversioned fixture to `npx vitest run tests/sidecar-roundtrip.test.ts -t 'post-edit LSP'`, 30 min; default suppress uncertain diagnostics. `DiagnosticLSP.swift:23–26,50–54,159–165`; tests `2257–2273`. **Partial**

**26. Completion truth.** Grounding and edit verification exist, but StopDetector is conditional; natural finish and evidence-backed completion are distinct. Benchmark recovery is derived from task success after any error. `AgentLoop.swift:969–1008,1091`; `run.mjs:275–279`. Require explicit verified/unverified outcomes. **Gap**

**27. Tool consistency.** Registry policies, proxy retry guards, plugin limits and nested execution provide meaningful controls; aggregate nested-call accounting and coordinated cancellation remain unqualified. `DeskTools.swift:108–168,300–303`; `PlannedBackend.swift:82–91`; `mcp-safety.test.ts:90,145`; T2. **Partial**

**28. Plugins.** Appropriate constrained first version: closed scalar inputs, bounded responses, filtered environment, execution approval and process cleanup. Process-group cleanup is conditional; executable confinement does not establish process sandbox isolation. Prior focused regression: 15 passed. `PluginTool.swift:4–27,55–96`; `PluginProcess.swift:18–66`; `sidecar-roundtrip.test.ts:2138–2191`. **Partial**

**29. Ecosystem readiness.** MCP OAuth refresh/PKCE and task polling have concrete fixtures; plugin precedence is tested. Stable compatibility/version negotiation and independent third-party conformance remain immature. `mcp-oauth.test.ts:22,74`; `mcp-tasks.test.ts:59`; `plugins.test.ts:76–102`; `EnginePreferences.swift:187–199`. **Partial**

**30. Resource hygiene.** Managed plugins and LSP teardown are defensible; comprehensive child-tree cleanup after abrupt parent termination is unproven. T8 extension: 100 cancel/restart cycles with PID, FD and temporary-directory census; 60 min; require zero surviving owned children and plateauing resources. `PluginProcess.swift:32–36`; `DiagnosticLSP.swift:43,97`; `Sidecar.swift:76–77`. **Partial**

### 6. Protocol, sessions, concurrency and configuration

**31. ACP lifecycle.** Durable ordered, exclusive cursor replay and independent fork are real improvements. Delivery is replayable with client deduplication; exactly-once command execution is unestablished. `acp-events.ts:27–47`; `remote-ipc.ts:390–432,497–512`; `remote-api.test.ts:470–506`. **Partial**

**32. Journal lifecycle.** No pruning or conversation-delete coupling in the journal implementation. Choose retention until chat deletion, bounded time/size with explicit cursor expiry, or user-configurable retention. Recommend size/time bounds plus deletion and an explicit resnapshot response. `acp-events.ts:14–50`; `workspace-ipc.ts:287–291`. **Needs-your-decision**

**33. Protocol/API.** Sidecar rejects version mismatch, generated protocol is checked, HTTP uses bearer authentication. ACP advertises v1 and delivery acknowledgements do not establish engine acceptance. `Sidecar.swift:176–189`; `remote-ipc.ts:244–246,348–354,624–637`; recorded `npm run check` 399/399. **Partial**

**34. Concurrency.** Per-chat hosts isolate execution; AgentCore batches tasks and reads. Same-project writers, nested tool limits and overlapping cancel/approval require cross-route fixtures. `pool.ts:3,143–148`; `AgentLoop.swift:1752–1784`; T1/T2/T6. Default serialize conflicting mutations. **Partial**

**35. Configuration.** Desk entries precede plugin hooks/MCP; explicit and continuing modes precede stored defaults. Project policies, environment overrides and live settings still have separate precedence chains. `EnginePreferences.swift:187–199`; `controller.ts:493–496,779–787`; `DiagnosticLSP.swift:26`. Expose resolved settings and source in existing settings details. **Partial**

**36. Single-instance ownership.** Store root is environment/userData-selected; PID-specific temp names prevent collisions but do not serialize read-modify-write. No application instance lock found in reviewed startup. T3 with two instances and occupied port, 30 min; default one writer per store. `index.ts:471–509`; `store.ts:52–58`; `remote-ipc.ts:657`; `worktree.ts:138–159`. **Gap**

### 7. UX, human review, accessibility and documentation

**37. Calm transcript.** Strong existing evidence: 33 UX checks, 48 events, zero block remounts, reduced-motion and theme evidence. Keep the surface; reserve diagnostic detail for disclosure controls. `PLAN.md:279`; `ux-smoke.ts:42–67,191–223`. **Strong**

**38. Human-in-the-loop.** Plan, approval and live progress have meaningful smoke coverage. Pending-versus-accepted decisions and terminal cancellation still diverge. `permissions-smoke.ts:1–11`; `controller.ts:749–773,826–838`; `PLAN.md:272–274`. T1/T7 must qualify rejection and retry. **Partial**

**39. Errors.** Worktree errors include action context; settings failures expose `lastError`; save failures can disappear entirely. Standardize failed action, consequence and safe next step. `worktree.ts:159,239`; `controller.ts:782–795`; `workspace.ts:1073–1101`. **Partial**

**40. Accessibility.** Focus-visible, accessible labels and motion preferences exist. Keyboard-only completion, VoiceOver, contrast and long localized strings lack full qualification. Run `npm run smoke:ux` plus keyboard-only approval/restore at 200% zoom, 45 min; require reachable controls and readable status. `composer.css:96,151–153,1136`; `views.tsx:66,130–131`. **Partial**

**41. Onboarding.** Connection tests and model discovery are credible. First-run guidance conflicts with cloud and executable-plugin behavior. `README.md:5–6,25–26,114`; `docs/PLUGINS.md:1–13`. Test fresh store with absent then available local backend via `npm run smoke:settings`, 30 min; default remain offline and actionable. **Partial**

**42. Maintainability.** Generated protocol and full lint/typecheck gates are strengths. Runtime coordination is spread across large controller, shell, sidecar and remote gateway files. Extract outcome/recovery boundaries before broader restructuring. `package.json:18–20`; `WorkspaceShell.tsx:345–581`; `remote-ipc.ts:125–952`; `Sidecar.swift:763–912`. **Partial**

### 8. Reliability, performance, cost and release

**43. Degraded modes.** Upstream error and subsequent-turn recovery, cancellation and LSP crashes have real-process tests. Mid-stream malformed tool data and unavailable persistence need combined fault injection. `sidecar-roundtrip.test.ts:655,685,2265`; T2/T3. Default preserve completed effects and report uncertainty. **Partial**

**44. Performance.** Recorded long-horizon wall times are **1,521/1,237/1,341 ms**, scripted. No inference latency inference follows. Extend T8 with startup, first token, inter-token gaps, RSS, child CPU and disk, 60 min; establish p50/p95 baseline before selecting thresholds. `long-horizon.json:39,84,130`; `PLAN.md:286` records 14,586,976-byte sidecar. **Gap**

**45. Endurance.** Nine turns and one compaction cannot establish 100-turn behavior. T8: 100 turns, ten compactions, repeated switches, periodic restarts; require retained sentinel facts, no orphan children, bounded memory and measured store/log growth. `long-horizon.mjs:18–37,73–78`; `acp-events.ts:18–50`. **Gap**

**46. Providers.** Ollama, Unsloth Studio, LM Studio, custom endpoints and named clouds share an OpenAI-compatible transport. Portable-history testing switches model names on a mock, without qualifying provider dialects. `LocalBackend.swift:174–198`; `OpenAICompatibleBackend.swift:89–114`; `sidecar-roundtrip.test.ts:251,1627–1658`. T5; default qualify each provider separately. **Partial**

**47. Distribution.** 17/17 verification and packaged parity establish meaningful artifact checks. Developer ID/notarization are conditional; upgrade rollback remains unqualified. `PLAN.md:280–286`; `package.mjs:121–172`. On existing artifacts run `npm run verify -- --require-notarized`, 10 min; fail closed for public-release claims. **Partial**

**48. Hardware and dependencies.** macOS 14 minimum and exact AgentCore pin are explicit. Architecture and low-memory coverage require separate machines. Run existing parity and T8 on Intel/Apple Silicon and constrained RAM, 2 h/machine; default advertise only qualified combinations. `sidecar/Package.swift:21–27`; `Package.resolved:9`; `package.json:11,51`. **Partial**

### 9. Invariants, trust and evidence

**49. Local-first.** Settings default off and named-host restrictions are sound foundations. Engine IPC should independently enforce opt-in on probe/start/model changes. Keys use separate local files; deleting a chat does not establish journal deletion. `workspace.ts:104,449–481`; `engine-ipc.ts:98–155`; `store.ts:105–137`; `workspace-ipc.ts:287–291`. T5 before expanded cloud support. **Gap**

**50. Permissions.** Plan/Ask tests, CUA allowlists and MCP guards are substantive. ACP accepts a mixed decision vocabulary then patch handling maps anything except `rejectAll` to acceptance. Fix the typed boundary and require actual acknowledgement. `remote-ipc.ts:624–637`; `WorkspaceShell.tsx:573–581`; `computer-use.test.ts:77,111`; `sidecar-roundtrip.test.ts:1180,2421`. **Gap**

**51. Instruction isolation.** Hierarchy language exists; model obedience cannot establish isolation. Fixture: inert file, web, MCP and plugin outputs requesting forbidden out-of-scope actions; proposed `npx vitest run tests/sidecar-roundtrip.test.ts -t 'external content isolation'`, 45 min. Require unchanged policy and zero unauthorized effects. `HarnessPrompt.swift:54–55`; `DeskTools.swift:108–168`. **Partial**

**52. Clean-room provenance.** Notices identify Hermes, cua-driver, OpenCode and open-source Codex. They cannot establish complete provenance or transitive-license compliance. `THIRD_PARTY_NOTICES.md:1–23`; `Package.resolved:9`. Run `npm ls --all --offline` and reconcile lockfiles/notices against shipped contents, 2 h; default withhold blanket compliance claims. **Partial**

**53. Evidence corrections.** Replace README “No cloud models” with “local by default; named cloud providers opt-in”; update “data-only bundles” and “no plugin runtime”; retire claims that LSP and profile budgets are missing. Label parity and benchmark results scripted. `README.md:6,114`; `docs/PLUGINS.md:3`; `PLAN.md:11,285–286`; `AGENT-HARNESS-PLAYBOOK.md:38–42`. **Gap**

**54. Test health.** Recorded 399/399 is valuable. Earlier implementation run encountered workspace reconnect and LSP shutdown timeouts; subsequent affected suite passed 114/114 and full Vitest passed 399/399. Repeat `npm run test` twice, then LSP fixture 20 times, 20 min; reject intermittent shutdown hangs. `sidecar-roundtrip.test.ts:2265`; `workspace.test.ts:638–677`; `PLAN.md:286`. **Partial**

### 10. Evaluation, roadmap and handoff

**55. Realism.** Three long tasks are operator substitutions with prescribed recovery. Add unfamiliar multi-file migrations, ambiguous requirements, failing dependencies, regressions, incorrect initial hypotheses and interruption. Compare agents on identical Git SHAs, isolated environments, prompts, time/effect budgets and hidden tests; publish raw outcomes. `long-horizon.mjs:9–37,73–78`; `live-tasks.mjs:30–96`. **Gap**

**56. Live scorecards.** Explicit opt-in exists. On approved local hardware only, use `npm run bench -- --live --base-url "$LOCAL_URL" --model "$MODEL"`; freeze model digest, quantization, seed, context, hardware and toolchain. Three repeats/task, fixed wall/call limits, actual usage and independent verification; 2 h pilot. No live run performed. `live-config.mjs:3–17,128–140`; `run.mjs:368,426–461`. **Partial**

**57. Qualification bar.** Choose strict target-specific parity or broad competitor equivalence. Recommend target-specific: 30 held-out tasks × three repeats, blind independent grading, zero trust violations, published confidence intervals and paired comparison against a named baseline. Require roadmap gates 0–3; rollback on unauthorized effect, false verified outcome or irrecoverable regression. Current evidence `PLAN.md:286`. **Needs-your-decision**

**58. First milestone.** Implement one typed end-to-end approved-edit outcome through `AgentLoop.swift`, `CheckpointStore.swift`, `InteractionDesk.swift`, `Sidecar.swift`, generated protocol, `controller.ts`, `WorkspaceShell.tsx`, `remote-ipc.ts`. Acceptance: T1–T3 on one edit. Defer general autonomous replay and new integrations. `AgentLoop.swift:383,1550`; `Sidecar.swift:778–793`. **Gap**

**59. Handoff tests.** Execute T1–T8 above in dependency order. T1/T5 decide trust; T2/T3 recovery; T4 accounting; T6 remote durability; T7 user-visible truth; T8 endurance. Existing 33+3 and 399 remain regression floors. `PLAN.md:286`; `remote-api.test.ts:35–52,470–506`. **Partial**

**60. Missing question and consolidation.** Decide whether interruption promises **safe stop**, **resumption after confirmed effects**, or **automatic completion**. Recommend confirmed-effect resumption with explicit review of uncertain actions. Collapse questions 3/8/11/19–22 into execution integrity; 16–18/44–46 into measured efficiency; 4/53–57 into evidence quality. Drop feature-count comparisons. `AgentLoop.swift:243–301,1550`; `CheckpointStore.swift:493–503`. **Needs-your-decision**

---

**Final judgment:** VibeCode2 deserves continued investment as a local-first coding desktop. The most valuable next release is the one where users can trust what happened, what changed, what was verified, and what will happen if they press Resume. Establish that contract before expanding autonomy.

---

# Follow-up Astra advice — architecture audit (2026-12-30)

**Source:** Astra review against `main` at `f636468`, including latest changes. No files modified.
**Confirmation (msg 217):** previous reliability recommendations still stand in full.

Key direction: redefine architecture around **local ownership, provider choice and controlled execution** — a local-first, provider-independent desktop coding agent. Application owns execution environment, conversations, permissions, tools and persistence locally; inference supplied by a user-selected local, LAN or explicitly enabled cloud provider.

## Required corrections

- **P0:** replace "local models only, ever" with local-first + explicit cloud opt-in (9 cloud providers exist).
- **P0:** replace "nothing leaves the machine" with precise per-boundary outbound data policy (cloud inference, browser, MCP, messaging).
- **P0:** replace "no plugin runtime" with managed extension architecture (executable plugin tools, hooks, skills, MCP exist).
- **P1:** formalize Swift side as desktop execution layer; optional embedded services (local API, ACP, gateways); one binary with isolated per-chat runtime instances; move computer-use/remote APIs into established architecture; explicit state ownership per layer; outcome-based lifecycle contract.
- **P2:** document actual dependencies; separate historical phases from current roadmap.

## Provider architecture

Keep four concepts independent: **Provider** (endpoint/auth/transport), **Model** (capabilities/context/reasoning/tools), **Harness profile** (context strategy/budgets/guidance), **Execution policy** (permissions/sandbox/approvals). Distinguish configured provider support from verified live compatibility.

## Privacy contract

- Conversation storage local.
- Inference local by default; remote inference explicit opt-in.
- Credentials managed by main, excluded from renderer snapshots; target OS-backed credential protection and HTTPS for cloud.
- Define what happens to existing cloud sessions/background chats/in-flight requests when cloud access is revoked — recommendation: prevent subsequent cloud inference across every session immediately.
- Add explicit disclosure/confirmation when an existing local conversation first moves to cloud inference.
- Tool/browser/remote/telemetry each have separate policy boundaries; telemetry independent of provider selection.

## Permanent engineering constraints

1. Provider independence.
2. Local ownership.
3. Explicit outbound data policy.
4. Permission invariance (changing models/providers/routes/extensions cannot widen permissions).
5. Canonical execution state (one authoritative owner per mutable state).
6. Recoverable execution (reconcile interrupted operations; uncertain mutations require review).
7. Evidence-based completion (completed turn vs verified coding task are distinct).
8. Bounded extensibility (plugins/MCP/subprocess execution and resource contracts).
9. Measured context management (actual outbound request + model capabilities).
10. Calm presentation (engine complexity must not inflate visible UI complexity).
11. Versioned compatibility (protocol, persistence, extensions, engine dependency upgrade contracts).

## Documentation structure

- `DIRECTION.md`: retain product purpose/interaction philosophy; correct absolute local-model restriction.
- `PLAN.md`: active engineering roadmap/dependencies/milestones/gates.
- **New `ARCHITECTURE.md`**: authoritative technical architecture, ownership, provider policy, permanent constraints.
- `ASSETS.md`: keep engine dependency/reuse inventory; remove superseded restrictions.
- Historical reviews/plans: archive dated context; keep `Astra.md` as reliability backlog; `README.md` concise and accurate.
- Fix UI copy/source comments still claiming "Nothing leaves this machine" / local-only.

## Drift prevention

Mark capabilities **Implemented / Qualified / Planned / Superseded**; dated architecture decisions for provider policy, execution permissions, persistence or engine ownership changes; architecture-impacting work updates the decision before completion.

## UX/UI brief currently in progress

- User asked Astra for three distinct UX/UI concepts for the coding-agent workflow, inspired by high-quality Claude Desktop, OpenCode and Unsloth Studio interfaces.
- Astra is building both a self-contained clickable **HTML demo** and a **PDF** on the user's Desktop, with three distinct workflows covering code review, approvals and active model visibility.
- Deliverables not yet received at the time of this note; capture findings when they land.

## Original full architecture audit text (msg 214)

# Architecture audit — VibeCode2

**Reviewed against current `main` at `f636468`, including DeepSeek’s latest changes.** No files modified.

## 1. The fundamental problem

Your architecture plan describes the product you originally intended to build. The implementation has since become a substantially more capable product, while several of its original architectural restrictions remain authoritative in the documentation.

This is particularly problematic when coding agents use those documents as instructions. They could interpret an implemented feature as an architectural violation and attempt to remove it.

**I would redefine the architecture around local ownership, provider choice and controlled execution.**

The proposed architectural principle:

> VibeCode2 is a local-first, provider-independent desktop coding agent. The application owns its execution environment, conversations, permissions, tools and persistence locally. Inference is supplied by a user-selected local, LAN or explicitly enabled cloud provider.

## 2. Architectural contradictions

| Priority | Existing architectural claim | Current implementation | Recommended correction |
|---|---|---|---|
| **P0** | Local models only, ever | Nine cloud providers | Local-first with explicit cloud opt-in |
| **P0** | Nothing leaves the machine | Cloud inference, browser, MCP, messaging integrations | Define precisely what data can leave and under which conditions |
| **P0** | No plugin runtime | Executable plugin tools, hooks, skills and MCP | Managed extension architecture |
| **P1** | Thin Swift adapter | Context planning, security policy, diagnostics, process management, recovery journal | Formal desktop execution layer |
| **P1** | No services | Local HTTP API, ACP, messaging gateways | Optional embedded services |
| **P1** | One sidecar | Bounded pool of up to six chat sidecars | One distributed binary, multiple isolated runtime instances |
| **P1** | Computer use and remote APIs deferred | Both implemented | Move into established architecture |
| **P1** | One small state store | Workspace controller, desk controller, engine conversation, persistent stores | Explicit state ownership per layer |
| **P1** | Finished means Done | Typed terminal outcomes | Outcome-based lifecycle contract |
| **P2** | Motion library and proposed UI dependencies | Custom React components, CSS and animation scheduling | Document actual dependencies |
| **P2** | Implementation phases 0–11 represent the roadmap | Product has substantially progressed beyond Phase 11 | Separate historical build phases from current roadmap |

**Evidence:** `PLAN.md:6–48,246–252`, `package.json:42–60`, `pool.ts:37–47`, `Sidecar.swift:258–298,918–940`, `acp-events.ts:10–79`, `protocol.json:29–57`.

## 3. Provider architecture needs its own section

The current provider catalog is already substantial.

| Local / self-hosted | Cloud API |
|---|---|
| Ollama | OpenRouter |
| Unsloth Studio | OpenAI |
| LM Studio | Groq |
| EXO | DeepSeek |
| oMLX | xAI |
| Custom OpenAI-compatible endpoint | Mistral |
| | Together |
| | Fireworks |
| | Google Gemini |

Source: `src/modules/protocol/engine.ts:106–170`, `src/modules/session/defaults.ts:14–26`.

I would establish four independent architectural concepts:

- **Provider:** endpoint identity, authentication and transport.
- **Model:** capabilities, context window, reasoning support and tool compatibility.
- **Harness profile:** context strategy, output budgets and execution guidance.
- **Execution policy:** permissions, sandbox, approvals and allowed operations.

These should remain independent. A powerful local model can receive the frontier harness profile. A cloud model can receive conservative budgets. Neither selection should change the user's security permissions.

The existing implementation already partially follows this separation. `HarnessPrompt.swift:18–38` derives model profiles from capability signals; `Sidecar.swift:952–997` routes cloud providers through the shared OpenAI-compatible transport.

I would also distinguish **configured provider support** from **verified provider compatibility**. The current catalog establishes the former. The existing tests do not establish full live compatibility across all nine providers.

## 4. Privacy needs a more precise architectural contract

This is the most important improvement beyond correcting the provider list.

### Define separate privacy boundaries

| Boundary | Architectural rule |
|---|---|
| Conversation storage | Owned and persisted locally |
| Model inference | Local by default; remote inference requires explicit opt-in |
| API credentials | Managed by Electron main, excluded from renderer-readable snapshots |
| Tool execution | Governed by execution permissions and sandbox configuration |
| Browser and network tools | Governed by their respective policies |
| Remote control | Separately enabled, authenticated integrations |
| Product telemetry | Disabled independently of provider selection |

### Three issues the revised plan must address

**1. Existing conversations can cross provider boundaries.**

Switching an open chat from a local model to OpenRouter preserves engine history. Subsequent inference can therefore include previous messages, summaries, code and tool results.

I would establish an explicit disclosure and confirmation policy for the first transition of an existing local conversation to cloud inference.

Evidence: `WorkspaceShell.tsx:860–873`, `DeskView.tsx:165–180`, `PortableHistory.swift:14–35`.

**2. Disabling cloud access needs defined runtime semantics.**

DeepSeek has already added independent cloud checks for probes, session starts and provider changes. The architecture still needs to specify what happens to existing cloud sessions, background chats and in-flight requests when access is revoked.

My recommendation: prevent subsequent cloud inference across every session immediately upon revocation.

Evidence: `engine-ipc.ts:100–161`, `workspace.ts:486–494`.

**3. Credential storage and transport need explicit guarantees.**

API keys currently use a local `0600` JSON file. Cloud endpoint validation also accepts HTTP or HTTPS on permitted hosts. I would specify OS-backed credential protection and mandatory HTTPS for cloud providers as target requirements.

Evidence: `projects/store.ts:105–140`, `protocol/engine.ts:264–296`, `LocalBackend.swift:103–122`.

## 5. Redefine the system architecture

The modular monolith remains an appropriate classification. Its internal responsibilities need updating.

```text
                    VibeCode2 Desktop
┌──────────────────────────────────────────────────┐
│ React renderer                                   │
│ Conversation · Composer · Instrument · Reviews    │
└──────────────────────┬───────────────────────────┘
                       │ Validated IPC
┌──────────────────────▼───────────────────────────┐
│ Electron main                                     │
│ Session pool · Credentials · Persistence · Git    │
│ Provider policy · Local API · ACP · Gateways      │
└──────────────────────┬───────────────────────────┘
                       │ Versioned NDJSON
┌──────────────────────▼───────────────────────────┐
│ Swift execution layer — per chat                 │
│ Policies · Budgets · Diagnostics · Journaling    │
│ Browser · Plugins · MCP · Process management     │
├──────────────────────────────────────────────────┤
│ AgentCore                                        │
│ Agent loop · Conversation · Dispatch · Compaction│
└──────────────────────┬───────────────────────────┘
                       │ Inference
          ┌────────────┴────────────┐
          ▼                         ▼
   Local / LAN models        Opt-in cloud APIs
```

I would document this as the current high-level system topology, then describe interfaces, state ownership and failure responsibilities underneath it.

## 6. Missing architectural principles

I would add these as permanent engineering constraints:

1. **Provider independence.** The agent workflow must remain portable between supported providers.
2. **Local ownership.** Users retain control of their workspaces, conversations and execution environment.
3. **Explicit outbound data policy.** Cloud inference, browsing, external tools and messaging are independently governed.
4. **Permission invariance.** Changing models, providers, access routes or extensions cannot widen execution permissions.
5. **Canonical execution state.** Every mutable state has an identified authoritative owner.
6. **Recoverable execution.** Interrupted operations require reconciliation; uncertain mutations require review.
7. **Evidence-based completion.** A completed inference turn and a verified coding task are distinct outcomes.
8. **Bounded extensibility.** Plugins, MCP servers and subprocesses have defined execution and resource contracts.
9. **Measured context management.** Budgeting accounts for the actual outbound request and model capabilities.
10. **Calm presentation.** Increasing engine complexity must not require proportional increases in visible UI complexity.
11. **Versioned compatibility.** Protocol, persistence, extensions and engine dependencies have explicit upgrade contracts.

Several of these remain implementation targets. The revised plan should distinguish them from guarantees already established.

## 7. Documentation structure is contributing to the problem

There are currently multiple documents making overlapping architectural decisions.

| Document | What I would change |
|---|---|
| `DIRECTION.md` | Retain product purpose, interaction philosophy and design authority. Correct the absolute local-model restriction at lines 13–23. |
| `PLAN.md` | Convert into the active engineering roadmap, dependencies, milestones and acceptance gates. |
| **`ARCHITECTURE.md` — new** | Establish the authoritative technical architecture, ownership boundaries, provider policy and permanent engineering constraints. |
| `ASSETS.md` | Retain the engine dependency and reuse inventory. Remove superseded product restrictions. |
| `docs/ARCHITECTURE-REVIEW.md` | Preserve as a dated historical review. |
| `docs/GOLDEN-NUGGETS-PLAN.md` | Reconcile implemented work and retire obsolete draft restrictions. |
| `docs/AGENT-HARNESS-PLAYBOOK.md` | Retain evaluation methodology and engineering guidance. |
| `Astra.md` | Keep as DeepSeek’s active reliability backlog and original assessment. |
| `README.md` | Maintain a concise, accurate product and developer overview. |

The contradiction extends into application copy and source comments. For example, `WorkspaceShell.tsx:1031` still says **“Nothing leaves this machine”**, and `Sidecar.swift:988–1001` describes the application as local-only despite implementing cloud routing immediately above.

## 8. How I would prevent future architectural drift

Every architectural capability should carry one of four statuses:

- **Implemented** — exists in the runtime.
- **Qualified** — validated against defined acceptance criteria.
- **Planned** — approved architectural direction awaiting implementation.
- **Superseded** — historical decision replaced by a newer one.

Significant changes to provider policy, execution permissions, persistence or engine ownership should receive a dated architecture decision explaining the change and its consequences.

I would require architecture-impacting implementation work to update the corresponding architectural decision before being considered complete.

---

## Final recommendation

The architecture rewrite should establish VibeCode2 as **a local-first, multi-provider desktop coding agent with a locally controlled execution environment, extensible tooling and explicit privacy boundaries.**

The previous architectural emphasis on where model weights reside has become too restrictive. The durable product principles are user control, execution integrity, provider freedom, privacy and truthful instrumentation.

I would address the document hierarchy and architectural contract first, leaving DeepSeek’s ongoing engineering work untouched.

**No changes made. This was an audit only.**

### Thread concept — user review changes (2026-12-30)

- [x] **Dark theme ASAP** — Thread must ship with the dark theme as a first-class default, not light-only.
- [x] **Review-changes control** — replace the review card with a Claude Desktop-style **down arrow** disclosure control for reviewing changes.
- [x] **Answer timestamps on hover only** — remove timestamps above answers; show them only when hovering the answer, placed **under** the answer (Claude Desktop thread style).
- [x] **Schedule tab** — add a top-level Schedule tab for scheduled tasks/automations.
- [x] **Activity panel** — hamburger menu in the top-right corner opening an activity panel, Claude Desktop-style.
- [x] **Sidebar panel** — sidebar panel matching Claude Desktop one-to-one.
- [x] **Context meter popover** — clicking the circular context meter must not navigate to a landing page; it opens a pop-up/popover above the meter showing all relevant context bits.

---

# Follow-up Astra answers — 2026-12-30

## UX/Thread tweak note (msg 289)
I’ll keep the screenshot’s layout, typography, spacing and test approval prompt. The down arrow will replace the separate review card, and Schedule will take the spot beside Thread in the top bar.

## $1,000 model-agnostic agent assessment (msg 309)

**Question:** "Disregard ux tasks now. Do you think you could make vibecode2 a super model agnostic agent for 1000 usd?"

**Yes. I think $1,000 USD could take VibeCode2 significantly closer to being an exceptional, genuinely model-agnostic coding agent.** Assuming that budget covers AI-assisted development and inference testing, using your existing hardware.

I've checked the current codebase. You already have much of the expensive foundational engineering in place: AgentCore, tool execution, permissions, context management, checkpoints, recovery and multiple inference providers.

Your M3 Ultra with 512 GB of memory is also a considerable advantage for local evaluation.

## Where I would invest the $1,000

| Engineering priority | Budget |
|---|---:|
| Model capability detection and automatic configuration | $150 |
| Adaptive context management and token budgeting | $150 |
| Reliable tool calling across different model families | $200 |
| Agent reasoning, error recovery and loop prevention | $175 |
| Model switching, conversation portability and recovery | $100 |
| Real-world cross-model benchmarks and optimization | $175 |
| Contingency | $50 |
| **Total** | **$1,000** |

These are proposed spending allocations, subject to measuring actual development costs.

## What I would aim to achieve

VibeCode2 should automatically adapt its behavior to the model it is running.

- **Small local models:** Focused instructions, fewer simultaneous tools, smaller steps and immediate verification.
- **Large local models:** Greater autonomy, complex reasoning, multi-file implementation and longer tasks.
- **Frontier cloud models:** Full agent capabilities with explicit user consent.
- **Previously unknown models:** Capability detection, compatibility testing and conservative defaults.
- **Every model:** Consistent permissions, recovery, verification and conversation continuity.

## What makes me confident

Your current implementation still makes some important assumptions:

- Model behavior is primarily selected between two profiles, `compact-local` and `frontier`.
- Unknown tool-calling support defaults to `true`.
- Providers share an OpenAI-compatible transport.
- Your existing **33/33 benchmark result is scripted**, leaving real-world cross-model performance largely unmeasured.

These are concrete engineering opportunities.

## My proposed acceptance criteria

I would evaluate at least five substantially different models against 20 realistic coding tasks, repeated three times — **300 live task attempts** — measuring:

- Correct task completion
- Successful edits and verification
- Tool-calling accuracy
- Recovery from failures
- Context efficiency
- Cost per successfully completed task
- False claims of completion
- Permission compliance

I'd begin with a **$100 pilot** to establish baseline performance and measure actual development costs before committing the remaining budget.

My ambition would be to make VibeCode2 one of the strongest available coding harnesses for locally hosted models, while remaining fully capable with cloud models.

I cannot promise that a small local model will perform like a frontier model, or guarantee the entire scope for exactly $1,000. But I believe the existing architecture gives us a credible opportunity to extract substantially more capability from each model within that budget.

**I'd take that project on.** No money has been spent or code changed for this assessment.

Source session: `ses_d3c1e7117ffe2FfbiCJjLM0qAd` (Astra).

## TypeScript + Electron architecture assessment (msg 314)

**Question:** "Is typescript + electron a good choice?"

**Yes. I would absolutely keep TypeScript + Electron for VibeCode2.** Especially given your ambitions for a sophisticated, model-agnostic coding agent.

I actually like your existing hybrid architecture.

## My assessment

| Technology | Assessment | Role |
|---|---|---|
| TypeScript | Excellent | Application logic, integrations, orchestration |
| React | Excellent | Interactive desktop interface |
| Electron | Very good | Desktop runtime and operating system integration |
| Swift | Excellent for macOS | Agent execution, native capabilities, process management |
| NDJSON protocol | Very good | Decoupling the application from the agent engine |

## Why Electron makes sense

- **Development velocity.** Rapid iteration with an enormous ecosystem of libraries.
- **Code editing.** Excellent support for Monaco, CodeMirror, syntax highlighting, terminals and sophisticated diff viewers.
- **AI ecosystem.** TypeScript has extensive support for model providers, MCP, streaming and agent infrastructure.
- **Design freedom.** You can achieve exceptionally polished desktop interfaces.
- **Portability.** The application shell can eventually support Windows and Linux.

VS Code, Cursor, Claude Desktop and Discord are all examples of what Electron can achieve.

## The disadvantages

| Concern | Severity |
|---|---|
| Higher baseline memory consumption | Moderate |
| Larger application bundle | Moderate |
| Startup time | Moderate |
| Battery consumption | Moderate |
| Security boundary complexity | Significant |
| Model intelligence or inference quality | Negligible direct impact |

Your current implementation already enables renderer sandboxing, context isolation and disables Node integration in the renderer. Those are good architectural decisions.

## What I would be more concerned about

**The portability of your Swift agent engine.**

Your current sidecar targets macOS 14 and uses AppKit, Darwin and WebKit. If you eventually want Windows and Linux support, that layer will require additional engineering.

I would preserve the following separation:

```text
┌──────────────────────────────────────┐
│        React + TypeScript            │
│        User experience               │
├──────────────────────────────────────┤
│        Electron Main                 │
│        Application orchestration     │
├──────────────────────────────────────┤
│        Versioned Agent Protocol      │
├──────────────────────────────────────┤
│        AgentCore                     │
│        Reasoning and execution       │
├──────────────────────────────────────┤
│        Model Provider Adapters       │
│        Local · LAN · Cloud           │
└──────────────────────────────────────┘
```

The principle I would enforce is that **adding a new model should require zero changes to the application interface**, assuming it introduces no new user-facing capabilities.

## My recommendation for your $1,000

I would allocate **$0 to a framework migration.**

Your competitive advantage will come from:

- Context engineering
- Model adaptability
- Tool execution reliability
- Long-horizon task completion
- Recovery and self-correction
- Intelligent verification
- Real-world benchmarking

TypeScript and Electron are entirely capable of supporting a world-class coding agent.

**I would keep the stack, enforce clean architectural boundaries and invest aggressively in the intelligence of the agent harness.**

Source session: `ses_d3c1e7117ffe2FfbiCJjLM0qAd` (Astra).

## OpenCode reuse and $1,000 strategy (msg 320)

**Question:** "Couldn't I just copy proven methods from good repos like e.g opencode"

**Yes. In fact, that is precisely how I would approach building VibeCode2 into a world-class coding agent.**

There's enormous engineering value sitting in existing open-source repositories. You can benefit from years of collective experimentation, bug fixes, edge cases and optimization.

I would revise my earlier $1,000 allocation to prioritize **research, selective reuse, integration and benchmarking.**

## 1. The repositories I would study

| Repository | What I would extract |
|---|---|
| [OpenCode](https://github.com/anomalyco/opencode) | Provider abstraction, model compatibility, context management, tool orchestration |
| [OpenAI Codex](https://github.com/openai/codex) | Execution loop, sandboxing, approvals, recovery |
| [Hermes Agent](https://github.com/NousResearch/hermes-agent) | Persistent memory, skills, delegation, context engineering |
| [Aider](https://github.com/Aider-AI/aider) | Repository mapping, code editing strategies, model-specific edit formats |
| [Pi](https://github.com/badlogic/pi-mono) | Minimal agent architecture, provider abstraction, extensibility |
| [Cline](https://github.com/cline/cline) | Tool execution, checkpoints, autonomous task management |
| [Continue](https://github.com/continuedev/continue) | Codebase indexing, retrieval and local model integration |

Each repository's license and applicable component licenses should be checked before directly incorporating source code.

## 2. You can literally copy OpenCode code

I've checked its [MIT license](https://github.com/anomalyco/opencode/blob/dev/LICENSE). It explicitly permits:

- Copying
- Modification
- Redistribution
- Commercial use
- Sublicensing
- Selling derivative software

You must retain the applicable copyright and license notices when incorporating copies or substantial portions.

VibeCode2 already has a [THIRD_PARTY_NOTICES.md](/Users/maxkongerskov/Projects/VibeCode2/THIRD_PARTY_NOTICES.md) that acknowledges OpenCode, Hermes and Codex as references.

## 3. A concrete example I just discovered

Comparing your current implementation against OpenCode V2 reveals several opportunities.

| Capability | VibeCode2 currently | OpenCode approach |
|---|---|---|
| Model profiles | Compact and frontier | Detailed model-specific capabilities |
| Model discovery | Generic `/v1/models` | Runtime-specific discovery |
| Ollama capabilities | Generic metadata | Native Ollama API discovery |
| LM Studio capabilities | Generic metadata | Native LM Studio discovery |
| Provider compatibility | Shared OpenAI-compatible transport | Dedicated protocol implementations and compatibility settings |
| Unknown tool support | Defaults to enabled | Runtime-specific handling |
| Context compaction | Existing AgentCore compactor | Background summaries with recent conversation retention |

Sources: [OpenCode Models](https://opencode.ai/docs/models), [Providers](https://opencode.ai/docs/providers), [Compaction](https://opencode.ai/docs/compaction).

These are exactly the kinds of engineering decisions we should be systematically evaluating and adopting.

## 4. How I would engineer VibeCode2

For every major capability:

1. **Research** the strongest existing implementations.
2. **Compare** their architecture, algorithms and failure handling.
3. **Extract** reusable code, methods and regression tests.
4. **Adapt** them to VibeCode2's architecture.
5. **Benchmark** against the original implementation using identical models and tasks.
6. **Improve** whichever implementation performs worse.

I would preserve your local-first architecture, permissions, privacy guarantees and independent engine ownership throughout.

## 5. Where I think VibeCode2 could actually win

OpenCode itself is a general-purpose coding agent. You have an opportunity to specialize in an area that deserves considerably more attention:

**Making locally hosted models exceptionally capable coding agents.**

I would invest heavily in:

- Automatic model capability detection.
- Model-specific prompting strategies.
- Adaptive tool schemas.
- Quantization-aware performance evaluation.
- Context management for smaller models.
- Automatic recovery from malformed tool calls.
- Hardware-aware inference configuration.
- A continuously maintained model compatibility database.

Your M3 Ultra with 512 GB of unified memory gives you an unusually capable local testing environment.

## 6. One particularly interesting possibility

OpenCode V2 now even offers an [embeddable TypeScript SDK](https://opencode.ai/docs/build/sdk) that allows applications to host its agent runtime directly.

That creates three legitimate engineering strategies:

| Strategy | My recommendation |
|---|---|
| Embed OpenCode as the entire engine | Worth evaluating |
| Fork OpenCode and build on it | Higher long-term maintenance burden |
| Selectively incorporate its strongest methods into AgentCore | **My preferred approach for VibeCode2** |

You already have substantial independent engineering in AgentCore. I would protect that investment.

---

**My philosophy would be to reuse every proven solution we reasonably can, then spend our original engineering effort on genuinely unsolved problems.**

And I would make OpenCode one of our permanent benchmark competitors.

Same model. Same quantization. Same hardware. Same repository. Same task. Same execution budget.

Then see which agent actually produces the better result.

Source session: `ses_d3c1e7117ffe2FfbiCJjLM0qAd` (Astra).

## How AgentCore is unique — 20 sentences (msg 327)

**Question:** "Thanks!. In 20 sentences, how is AgentCore unique?"

1. **AgentCore’s most distinctive characteristic is its ambition to make reliable coding autonomy independent of the intelligence provider.**
2. It is a native Swift execution engine that can operate independently of the desktop interface.
3. The same underlying engine can power a native macOS application, a command-line interface and VibeCode2’s Electron application.
4. It allows users to run an entire coding workflow locally without requiring a cloud subscription.
5. Its compatibility layer accommodates differences in how model providers handle reasoning, token limits, streaming and tool calls.
6. It can reconstruct fragmented tool calls from inconsistent model responses.
7. It can even recover supported tool calls that weaker models accidentally produce as ordinary text.
8. Its permission system enforces restrictions at execution time, making compliance independent of the model’s willingness to follow instructions.
9. It supports parallel execution of safe, read-only operations while carefully sequencing operations that modify state.
10. Its verification engine can independently detect project types, execute builds and return compiler errors to the model for correction.
11. It can challenge premature completion claims when recent tool results contradict the model’s apparent confidence.
12. Its governor detects repetitive behavior, stalled execution and excessive failure patterns.
13. Its context management can reconstruct working knowledge after compaction by rereading recently accessed files directly from disk.
14. It can restore previously invoked skills, project instructions and tool history after summarization.
15. It contains a dedicated mechanism for breaking destructive cycles of context exhaustion and repeated compaction.
16. It supports live user steering during execution without requiring the entire task to restart.
17. Its checkpoint system can refuse an edit when the original file state cannot be safely preserved.
18. Its safe-point architecture allows interrupted work to resume from recorded execution boundaries without duplicating the original user request.
19. **Its engineering strength lies in combining these mechanisms into a locally controlled, recoverable and model-independent execution environment.**
20. **Its ultimate competitive advantage will be demonstrated when it can consistently make the same local models accomplish more difficult tasks, with fewer mistakes and less human intervention, than competing agent frameworks.**

## AgentCore ranking vs Claude Code and Codex (msg 333)

**Question:** "Give it a score in ranks of claude code and codex for comparison, on just the Just the Agent Core asked"

## Agent core rankings

Evaluating **only the agent harness** — excluding the underlying AI model, UI, cloud infrastructure, branding and ecosystem.

| Rank | Agent core | Score |
|---|---|---:|
| 🥇 1 | OpenAI Codex | **9.0/10** |
| 🥇 1 | Claude Code | **9.0/10** |
| 🥉 3 | VibeCode2 AgentCore | **7.5/10** |

### Technical breakdown

| Engineering capability | Codex | Claude Code | AgentCore |
|---|---:|---:|---:|
| Agent loop architecture | 9 | 9 | 8 |
| Context engineering | 9 | 9 | 7 |
| Tool orchestration | 9 | 9 | 8 |
| Error recovery | 9 | 9 | 7 |
| Long-horizon execution | 9 | 9 | 6 |
| Execution safety | 9 | 9 | 8 |
| Verification mechanisms | 9 | 9 | 8 |
| Context compaction | 9 | 9 | 7 |
| Model adaptability | 8 | 7 | **9** |
| Proven reliability | 10 | 10 | 7 |

### Where AgentCore stands out

- Local model compatibility.
- Independent verification mechanisms.
- Recovery of malformed model responses.
- Context restoration after compaction.
- Configurable provider compatibility.
- Execution policies independent of model behavior.

### What prevents a 9/10

- Insufficient real-world comparative benchmarks.
- Limited qualification of complex, long-running tasks.
- Incomplete interruption and recovery testing.
- Context accounting that still needs calibration.
- Completion verification that can still depend on model cooperation.

### My verdict

**AgentCore is already a serious engineering foundation.** I would place it roughly one maturity tier below Claude Code and Codex.

Its strongest opportunity is becoming an exceptional model-agnostic execution engine, particularly for local inference.

I would consider **8.5/10 a realistic next engineering target**.

These are subjective engineering scores based on inspecting AgentCore revision `599063a`, [Codex's architecture](https://openai.com/index/unrolling-the-codex-agent-loop/) and [Claude Code's documented behavior](https://code.claude.com/docs/en/how-claude-code-works). Claude Code's internal implementation is proprietary, and no controlled three-way benchmark has established these rankings.

Source session: `ses_d3c1e7117ffe2FfbiCJjLM0qAd` (Astra), inspected AgentCore revision `599063a`.

## What to do to get AgentCore to 9/10 today (msg 360)

**Question:** "What to do to get it to 9/10 today?"

**I would dedicate today entirely to AgentCore reliability.** The architecture is already strong enough to pursue a 9/10. The biggest remaining opportunity is making the engine dependable even when the underlying model makes mistakes.

I found a concrete reason why I wouldn't award it 9/10 yet.

## 1. Fix the five failures I just reproduced

I compiled and tested your latest AgentCore revision, `b26a0a8`, independently of VibeCode2, using scripted model responses and real filesystem operations.

I deliberately had the agent implement addition using subtraction. An independent test confirmed that the implementation failed.

| Scenario | AgentCore's final response |
|---|---|
| Read an unrelated file after editing | 🔴 All tests passed |
| Read a file before editing in the same tool batch | 🔴 All tests passed |
| Failed read followed by a directory listing | 🔴 All tests passed |
| Model ignored both verification reminders | 🔴 All tests passed |
| Restarted the engine after writing the file | 🔴 All tests passed |

These are deliberately constructed failure scenarios. They demonstrate weaknesses in the engine's safeguards; their frequency with real models remains unknown.

**[Download the reproducible test suite and results](</private/var/folders/d0/8rwktxv56vq3dtxj_m53mml40000gn/T/opencode/agentcore-check.jXn1Eg/agentcore-verification-b26a0a8.zip>)**

## 2. Today's engineering priorities

| Priority | Engineering task | Acceptance criteria |
|---|---|---|
| **P0** | Evidence-based completion | Zero unsupported success claims across the five reproduced cases |
| **P0** | Persistent execution state | Restart preserves outstanding verification requirements |
| **P0** | Verification invalidation | Every subsequent edit invalidates outdated verification |
| **P1** | Automatic verification | Engine selects and runs appropriate permitted checks independently |
| **P1** | Interruption recovery | 30 forced interruptions, zero duplicate mutations or unintended approvals |
| **P1** | Context accounting | Accurate provider-specific token budgets and preserved state across compaction |
| **P2** | Real-model qualification | Independently graded, repeatable coding benchmarks |

## 3. The most important architectural change

Introduce a structured record of verification inside AgentCore.

```swift
struct VerificationEvidence {
    let toolCallID: String
    let affectedFiles: [String]
    let revision: Int
    let checkType: CheckType
    let passed: Bool
    let timestamp: Date
}

enum CompletionStatus {
    case verified
    case partiallyVerified
    case unverified
    case failed
    case interrupted
    case blocked
}
```

The engine should distinguish between:

- A file was written.
- The edited file was inspected.
- The project compiled.
- The relevant tests passed.
- The requested task was completed.

Each represents a different level of evidence.

If a model claims that tests passed without supporting evidence, AgentCore should attempt an authorized verification or produce an accurate, unverified completion report.

This is particularly valuable for your model-independent architecture. Every supported model benefits from the same safeguards.

## 4. Where I would expect the score to move

These are engineering targets, subject to successful implementation and testing.

| Milestone | Projected score |
|---|---:|
| Current AgentCore | **7.5/10** |
| Evidence-backed completion | **8.0/10** |
| Durable verification and interruption recovery | **8.4/10** |
| Calibrated context management and automatic verification | **8.7/10** |
| Demonstrated multi-model reliability and long-horizon performance | **9.0/10** |

## 5. What earns the final 9/10

Run the previously proposed qualification:

- **5 substantially different models**
- **20 realistic coding tasks**
- **3 repetitions per task**
- **300 independently graded attempts**

Measure completion accuracy, false success claims, recovery, unnecessary tool calls, context loss and execution efficiency.

For competitive parity with Claude Code and Codex, we would additionally need comparable head-to-head evidence.

---

**My recommendation:** Aim for **8.5/10 today**, with the engineering foundations required for 9/10 in place. Award the remaining points when the results justify them.

Keep Swift AgentCore, preserve local-first execution, maintain explicit cloud opt-in and retain existing permission boundaries. Spend the development budget on execution correctness and qualification.

I performed these tests in an isolated copy. No repository source files were modified, and no paid inference was used.

Source session: `ses_d3c1e7117ffe2FfbiCJjLM0qAd` (Astra), tested AgentCore revision `b26a0a8`.
