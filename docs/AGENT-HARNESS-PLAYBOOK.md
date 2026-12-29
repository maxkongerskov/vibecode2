# VibeCode2 Agent Harness Playbook

This is the shared vocabulary, quality map, gap scorecard, and copy-ready master prompt for
building and evaluating VibeCode2 as a serious local-first coding agent.

## 1. What to call these behaviors

The whole discipline is **agent harness engineering** (also called **agent scaffolding**,
**agent runtime**, or **context engineering** depending on which layer is being discussed).
The model is the engine; the harness is everything that makes it reliable: loop control,
context assembly, tool orchestration, permissions, recovery, visibility, and evaluation.

| Behavior | Technical / industry terms | VibeCode2 implementation |
| --- | --- | --- |
| User interrupts a running turn with new instructions | **Steering**, **mid-turn interjection**, **live steering**, **barge-in** | `user.steer` → AgentCore `InterjectionBuffer` |
| Future follow-up sent after current turn | **Queueing**, **deferred turn**, **follow-up** | `DeskController.send` queue path |
| Collapse older conversation into a summary | **Context compaction**, **conversation summarization**, **history folding** | `context.compact` / `FullReplaceCompactor` |
| Limit tool output | **Output budgeting**, **truncation**, **head/tail elision**, **context windowing** | `OutputBudget.trim` in sidecar |
| Recover from failed tool calls | **Error recovery**, **retry reflection**, **loop detection / doom-loop guard** | AgentCore reflection + CUA proxy repeat guard |
| Decide when a turn is done | **Stop detection**, **completion verification**, **continuation nudges** | AgentCore `GroundingPolicy` / `EditVerifyPolicy` / `StopDetector` |
| Keep the model grounded in files/tests | **Verification loop**, **tool-grounded execution**, **evidence-based completion** | read/edit/verify rules + benchmark |
| Load only relevant tools/skills | **Capability gating**, **progressive disclosure**, **tool discovery** | OpenCode-style CUA skill gating, deferred tools |
| Control what tools may do | **Guardrails**, **policy enforcement**, **approval gates**, **sandboxing** | Plan/Ask/Edit/Yolo, Seatbelt, CUA app allow/deny |
| Put a human in the loop | **HITL**, **approval UX**, **clarifying questions**, **interruptibility** | Approval cards, question cards, plan cards |
| Survive restarts and long work | **Checkpointing**, **durable execution**, **session resume**, **state persistence** | checkpoints, history resume, worktrees |
| Expose the harness to other apps | **Agent protocol**, **app-server**, **ACP**, **JSON-RPC streaming** | `/acp` SSE updates, local API, bots |
| Measure reliability | **Agent evaluation**, **harness benchmark**, **task success rate**, **regression gate** | `npm run bench` |

In short: call **Steer** *live steering / mid-turn interjection*, and call **Compact**
*context compaction / conversation summarization*. The umbrella term is **agent harness
engineering**.

## 2. Quality categories (the full map)

| # | Category | What "good" means | Current VibeCode2 status |
| --- | --- | --- | --- |
| 1 | **Agent loop & control flow** | turn lifecycle, stop detection, continuation, cancellation, live steering, budget caps | Strong: loop, stop policies, steer, cancel, background jobs |
| 2 | **Context engineering** | model-aware prompt, context assembly, compaction, output budgets, memory, resume | Medium-strong: budget/compaction plus model-aware harness profiles (compact local vs frontier) in the sidecar; compact focus UX and model-specific tool/iteration budgets still missing |
| 3 | **Tool orchestration** | typed schemas, discovery, parallel/serial dispatch, MCP lifecycle, capability gating | Strong, but generic MCP output budgeting and cross-provider recovery need hardening |
| 4 | **Permissions & safety** | modes, rules, approvals, sandbox, path confinement, prompt-injection boundaries, audit | Strong: policy guard, CUA allow/deny, audit; secrets/prompt-injection testing thinner |
| 5 | **Verification & code intelligence** | edit verification, build/test loop, LSP diagnostics, diff review, evidence | Medium-strong: model-callable `project_diagnostics` (TS `tsc --noEmit`, Python syntax compile, Swift package build) with capped `file:line` output and Plan/Ask gates, plus UI tsc panel and build guards; real LSP diagnostics and automatic post-edit push missing |
| 6 | **Evaluation & benchmarking** | scripted conformance, real-model task suite, scorecards, regression gates | Improving: 33 scripted offline tasks plus an opt-in live/local-model runner with natural-prompt tasks and JSON/Markdown scorecards; published cross-model live scorecards and long-horizon tasks still missing |
| 7 | **Extensibility** | skills, hooks, plugins, custom commands, custom tools, MCP OAuth/tasks | Strong: declarative plugin bundles (commands/agents/skills/hooks/MCP) with path confinement, provenance and task discovery; skills, hooks, MCP; plugin custom executable tools and SDK surface missing |
| 8 | **Interop & runtime APIs** | NDJSON protocol, ACP/app-server streaming, auth, session lifecycle, replay | Good: streaming ACP updates/cancel/approval + local API; full session fork/resume ACP still missing |
| 9 | **Computer/browser automation** | target binding, visible foreground, app policy, approvals, screenshots/activity | Strong start: CUA proxy policy, foreground launch, grouped activity, audit |
| 10 | **Human-in-the-loop UX** | calm transcript, approval clarity, steer/queue feedback, checkpoints, accessibility | Improving: hover metadata + Steer button + groups; steer feedback and some polish remain |
| 11 | **Persistence & recovery** | checkpoints, rewind, fork, worktrees, crash recovery, export | Strong: turn checkpoints, fork, worktrees, restore |
| 12 | **Observability & operations** | usage/tokens, logs, audit, blocked log, jobs, diagnostics, packaging | Medium-strong: instrumentation/logs/package; distributed traces/crash reports missing |
| 13 | **Distribution & trust** | signing, notarization, update channel, clean-install smoke, notices | Medium: packaged DMG and parity smoke pass; notarization and updater untested |
| 14 | **Automation & remote reach** | scheduled tasks, bots, webhooks, local API, auth controls | Medium: automations + Telegram/Discord/Slack mocked E2E; live bot credentials not verified |
| 15 | **Architecture & maintainability** | module boundaries, generated protocol, tests, docs, deterministic checks | Strong: check, tests, smokes, protocol codegen, clean commits |

Benchmark modes:

- `npm run bench` — offline scripted suite (33 tasks) against scripted local mock models; no network. Writes `benchmarks/results/latest.{json,md}`.
- `npm run bench -- --live --base-url http://127.0.0.1:8888/v1 --model <id>` (or `VIBECODE2_BENCH_LIVE=1` with `VIBECODE2_BENCH_BASE_URL` and `VIBECODE2_BENCH_MODEL`; optional key via `VIBECODE2_BENCH_API_KEY` or `--api-key-env NAME`; cloud providers need their `--backend <kind>`) — natural-prompt suite through the real sidecar against an opt-in OpenAI-compatible local/cloud backend. Writes `benchmarks/results/live-latest.{json,md}` without touching the scripted baseline.

## 3. What we are still missing (priority order)

1. **Real-model scorecards** — the opt-in live runner and natural-prompt suite exist, but scorecards still need to be run and published against local Unsloth/Qwen and a cloud model; long-horizon repair tasks are also still missing.
2. **Model-aware harness budgets** — the sidecar now adapts prompt guidance for compact local vs frontier/cloud models from model metadata; model-specific tool/iteration budgets and compact focus UX remain.
3. **Compaction UX** — `/compact [focus]`, preserve instructions, archived transcript access, visible compaction summary.
4. **True LSP code intelligence** — language-server diagnostics (TS/Swift/Python/Rust) and automatic post-edit diagnostics fed back to the model beyond the model-callable `project_diagnostics` command checks.
5. **Generic MCP hardening** — output budgets, repeat guard for all MCP servers (not only CUA), health/retry visibility.
6. **Safety depth** — secret redaction, prompt-injection/instruction-hierarchy tests, denial/audit review.
7. **Extensibility** — plugin-provided custom tools and a stable local SDK surface.
8. **Full ACP/session lifecycle** — create/resume/fork/close sessions and approvals with exact IDs, not only the active chat.
9. **HITL polish** — visible "Steer queued/delivered" status, queued-vs-steer clarity, keyboard/accessibility pass.
10. **Distribution** — Developer ID signing/notarization, updater verification, clean-machine live smoke.

## 4. The Super Ultra Prompt (copy-ready)

Use this as the master brief for an agent or worker building/reviewing an agent harness.
Replace the bracketed project context before sending it.

```text
You are a senior agent-harness engineer. Build (or harden) [PROJECT] so it is reliable,
honest, auditable, and calm to use — not a checklist of features.

MISSION
Make multi-step real work succeed reliably: the agent must inspect, plan when needed, act
through tools, verify results, recover from failures without looping, and stop only after
evidence. Keep all defaults local-first and private; cloud providers are explicit opt-in.
Never copy proprietary Claude Code code; use only clean-room behavior from public docs or
permissively licensed sources with attribution.

CORE CONCEPTS
Treat these as first-class harness capabilities, not hacks:
- agent harness / scaffolding / runtime: loop, context, tools, policy, UX, evaluation
- live steering / mid-turn interjection: a user follow-up interrupts the running turn,
  is appended to the live conversation plus a system reminder at the next safe checkpoint,
  and keeps all prior tool results and context intact
- context compaction / conversation summarization: fold older history into a durable
  summary while keeping recent turns and required state; make it visible and recoverable
- output budgeting: cap huge tool output with UTF-8-safe head+tail elision and an explicit
  omitted-bytes notice so headers and trailing failures both survive
- error recovery: actionable errors, reflection nudges, doom-loop guards, no identical
  failing retry without a changed plan
- verification loop: after edits, run the narrowest meaningful test/build/diff check; never
  claim success without evidence
- capability gating: show tools/skills only when available and authorized
- guardrails: Plan/Ask/Edit/Yolo modes, approvals, sandbox/write fence, per-app CUA policy,
  path confinement, audit logs; never weaken an existing safety gate
- human-in-the-loop: explicit approvals, clarifying questions, interruptibility, calm UI
- evaluation: every harness change must be measured by a repeatable local benchmark

NON-NEGOTIABLES
1. Preserve existing safety, sandbox, local-only, and permission invariants.
2. Keep the UI calm and simple: no clutter at rest, metadata/actions on hover or in drawers;
   never trade clarity for feature count.
3. Add tests and update smokes/benchmarks for every behavior; keep generated protocol
   TypeScript/Swift in sync and run the full check.
4. Prefer small, self-contained, reviewable changes with clean commits.
5. When a problem is found during live testing (blank window, provider switch, broken
   transcript), fix the root cause before adding surface features.

QUALITY CATEGORIES TO SATISFY
1 Loop/control flow · 2 Context engineering · 3 Tool orchestration · 4 Permissions/safety ·
5 Verification/code intelligence · 6 Evaluation/benchmarking · 7 Extensibility ·
8 Interop/runtime APIs · 9 Computer/browser use · 10 HITL UX · 11 Persistence/recovery ·
12 Observability · 13 Distribution/trust · 14 Automation/remote · 15 Architecture/tests.

WORKFLOW
1. Read the repository's existing harness docs, protocol, tests, benchmark results, and
   open gaps. Do not rebuild primitives the engine already provides; wire and guard them.
2. Write a short gap table: Category | Current state | Missing behavior | Smallest slice |
   Evidence gate.
3. Implement the highest-leverage missing slice. Before editing, name its failure modes and
   the tests that will prove them.
4. Verify with the narrowest checks first, then the full local gate (typecheck, lint, tests,
   benchmark, build/package if relevant). Use real tool execution, not mocked claims.
5. Report: what changed, evidence/commands, benchmark delta, blockers, next slice.

DEFINITION OF DONE
- The behavior works in the real runtime, not only a mock.
- A failing case is covered by a test/benchmark task.
- Context and prior work are preserved; state has a recovery path.
- Safety and local-first defaults are at least as strong as before.
- The user-facing surface stays simple and understandable.
```

## 5. How to use this with subagents

Give each worker one category-cluster slice, one worktree, the exact files it may touch, a
concrete evidence gate (`npm run check`, benchmark score, smoke), and a requirement to
commit its own work. Start independent slices in parallel; merge only after reviewing
their evidence and rerunning the full gate.
