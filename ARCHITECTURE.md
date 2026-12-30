# VibeCode2 — Architecture

Status: authoritative technical architecture (established 2026-12-30, incorporating Astra's
architecture audit). Product purpose and visual system remain in [DIRECTION.md](./DIRECTION.md);
build/delivery history and active engineering backlog are in [PLAN.md](./PLAN.md),
[Astra.md](./Astra.md), and [docs/AGENT-HARNESS-PLAYBOOK.md](./docs/AGENT-HARNESS-PLAYBOOK.md).

## 1. Principle

**VibeCode2 is a local-first, provider-independent desktop coding agent.** The application
owns its execution environment, conversations, permissions, tools and persistence locally.
Inference is supplied by a user-selected local, LAN or explicitly enabled cloud provider.

Local ownership is the invariant; where model weights live is a user choice. Cloud inference,
browsing, external tools, messaging integrations and local APIs are independently governed
outbound/data boundaries, not implied by choosing a model.

### Product surface contract (assistant-first)

VibeCode2 is two products in one boundary:

- **Human surface (`assistant` experience, default)** — conversation, outcomes,
  approvals in plain language, green/red change review, scheduled tasks, history
  and appearance. No user terminal, no code editor, no raw engine tool cards by
  default. This is what a person who relies 100% on the model sees.
- **Model capability (unchanged, full)** — `run_shell`, `execute_code`, file
  mutations, LSP, checkpoints, MCP, browser, computer use, subagents, worktrees and
  verification remain available to the model through the sidecar/AgentCore. The
  `developer` experience only reveals operator settings and diagnostics; it never
  changes what the model can do or bypasses permissions.

The renderer therefore owns presentation only: it never launches a user shell or
code editor (`workspace:terminal*` is intentionally absent) and hides engine
internals behind `WorkspaceSettings.experience === 'developer'`.

## 2. System topology

```text
                         VibeCode2 Desktop
┌──────────────────────────────────────────────────────┐
│ React renderer                                       │
│ Conversation · Composer · Instrument · Reviews       │
└───────────────────────┬──────────────────────────────┘
                        │ validated IPC (preload bridge)
┌───────────────────────▼──────────────────────────────┐
│ Electron main                                        │
│ Session pool · Credentials · Persistence · Git       │
│ Provider policy · Local API/ACP · Remote gateways    │
└───────────────────────┬──────────────────────────────┘
                        │ protocol/v0 NDJSON (stdio)
┌───────────────────────▼──────────────────────────────┐
│ Swift execution layer (one isolated sidecar per chat)│
│ Policies · Budgets · Diagnostics · TurnJournal       │
│ LSP · Browser · Plugins · MCP · Process management   │
├──────────────────────────────────────────────────────┤
│ AgentCore (pinned package)                           │
│ Agent loop · Conversation · Dispatch · Compaction    │
│ Safe-point resume · Checkpoints · Model transport    │
└───────────────────────┬──────────────────────────────┘
                        │ inference
          ┌─────────────┴─────────────┐
          ▼                           ▼
   Local / LAN models          Opt-in cloud APIs
```

The modular monolith classification remains appropriate; this topology is the current
internal responsibility map, not a microservice split.

## 3. State ownership

| Layer | Authoritative for | Not responsible for |
|---|---|---|
| Renderer | Presentation, composer/mode UI, transcript view state, approval/question UX | Filesystem store writes, credentials, process lifecycle |
| Electron main | Workspace store (projects, sessions, conversations, settings, modes, permissions, blocked, engine settings), API keys (`api-keys.json`, `0600`), per-chat `EngineSessionPool`, worktrees, local API/ACP journal, bots/gateways, package lifecycle | Agent loop semantics, tool execution policy |
| Sidecar (per chat) | protocol/v0 wire encoding, Plan/Ask/Edit/Yolo enforcement wrappers, context planner, output budgets, diagnostics/LSP, plugin/MCP/CUA/browser process adapters, turn journal and safe-point snapshots, checkpoint mirror/restore | Conversation ownership, long-term workspace persistence |
| AgentCore | Agent loop, `Conversation`, tool dispatch, compaction, grounding/stop/verify policies, safe-point callbacks/resume, checkpoint store | Desktop permissions UI, provider credential storage, OS process policy |
| Store | `~/Library/Application Support/VibeCode2/` (or `VIBECODE2_STORE_DIR`): JSON snapshots, `conversations/`, `worktrees/`, `acp-events.sqlite`, engine home, keys | Cloud provider state |

Every mutable state has one authoritative owner; renderer and sidecar projections are
derived caches reconciled through protocol events and checkpoints.

## 4. Provider, model, harness, policy

These concepts are independent and must not collapse into one enum:

| Concept | Meaning | Examples |
|---|---|---|
| **Provider** | Endpoint identity, authentication, transport | Ollama, Unsloth Studio, LM Studio, EXO, oMLX, custom `/v1`; opt-in OpenRouter, OpenAI, Groq, DeepSeek, xAI, Mistral, Together, Fireworks, Google |
| **Model** | Capabilities, context window, reasoning support, tool compatibility | `ModelSpec` / probed model metadata |
| **Harness profile** | Context strategy, output budgets, execution guidance | `compact-local` vs `frontier` (`HarnessPrompt.swift`, `ContextPlanner`) |
| **Execution policy** | Permissions, sandbox, approvals, allowed operations | plan/build/edit/yolo, rule grammar, Seatbelt, CUA allow/deny |

A strong local model can receive frontier guidance; a cloud model can receive conservative
budgets. Changing provider/model/profile/extensions must never widen execution permissions.

**Configured provider support is not verified live compatibility.** The provider catalog
lists supported endpoints; only explicit live scorecards qualify compatibility per model,
quantization, hardware and toolchain.

Current cloud-provider enforcement: main's engine IPC independently checks
`allowCloudProviders` for probe, start, model changes and subsequent commands. Cloud
credentials are main-owned and excluded from renderer snapshots.

## 5. Privacy and outbound-data boundaries

| Boundary | Rule |
|---|---|
| Conversation storage | Owned and persisted locally |
| Model inference | Local by default; remote inference requires explicit opt-in |
| Credentials | Managed by Electron main; excluded from renderer snapshots; target OS-backed protection |
| Tool execution | Governed by execution permissions and sandbox configuration |
| Browser/network tools | Governed by their own host/allow-list policies and approvals |
| Remote control | Separately enabled, authenticated loopback integrations |
| Product telemetry | Disabled independently of provider selection (no analytics SDK) |
| Local API/ACP | Loopback + bearer token; disabled unless enabled by user |
| Messaging integrations | Separately configured credentials and destinations |

Target guarantees to keep on the roadmap:

- Explicit disclosure/confirmation when an existing local conversation first crosses into
  cloud inference (history, summaries, tool results can be sent).
- Immediate runtime revocation: disabling cloud providers stops subsequent cloud inference
  across every session, not only UI hiding; existing sessions must fail closed.
- Cloud endpoints use HTTPS by default; credential storage should move to OS-backed
  protection where available.

## 6. Permanent engineering constraints

1. **Provider independence** — workflow remains portable across supported providers.
2. **Local ownership** — users retain workspaces, conversations and execution environment.
3. **Explicit outbound data policy** — cloud inference, browsing, tools, messaging and
   remote APIs are independently governed.
4. **Permission invariance** — changing model/provider/route/extension cannot widen permissions.
5. **Canonical execution state** — every mutable state has one authoritative owner.
6. **Recoverable execution** — interrupted operations reconcile; uncertain mutations are reviewed.
7. **Evidence-based completion** — completed inference turn and verified coding task are distinct.
8. **Bounded extensibility** — plugins/MCP/subprocesses have execution, timeout and output contracts.
9. **Measured context management** — budgets account for actual outbound request and model capabilities.
10. **Calm presentation** — engine complexity must not inflate visible UI complexity.
11. **Versioned compatibility** — protocol, persistence, extensions and engine pin have upgrade contracts.

## 7. Capability status and drift control

Every architectural capability is marked **Implemented** (exists in runtime), **Qualified**
(validated against acceptance criteria), **Planned** (approved direction), or **Superseded**
(historical decision). Current notable statuses:

| Capability | Status |
|---|---|
| Local-first workspace, permissions, sandbox, checkpoints | Implemented; qualified by check/smokes |
| Opt-in cloud providers + engine-IPC enforcement | Implemented; qualified by unit tests; live compatibility per provider Planned |
| Plugin executable tools / MCP / hooks / skills | Implemented; qualified by tests |
| Local API / ACP streaming, fork, replay, approvals | Implemented; qualified by tests/smoke |
| Safe-point resume + turn journal effect reconciliation | Implemented; qualified by sidecar/AgentCore tests; full 30-case interruption matrix Planned |
| Browser/computer-use policy adapters | Implemented; qualified by focused tests/CUA benchmark |
| Evidence-based completion UI contract | Planned |
| Notarization/updater rollback, hardware matrix | Planned/opt-in |

Significant changes to provider policy, execution permissions, persistence or engine
ownership require a dated decision entry here before implementation is considered complete.

## 8. Engine dependency and upgrade contract

- AgentCore is pinned in `sidecar/Package.swift` / `sidecar/Package.resolved`; the sidecar
  never edits a live upstream tree. Current pin: `29686cd5d6f5eb11271f2d2d2c8b94ff0361b390`
  (adds safe-point resume and checkpoint persistence outcomes).
- Protocol schema `protocol/v0/protocol.json` generates TS and Swift; `npm run protocol:check`
  is mandatory in `npm run check`.
- Persistence formats are versioned (`version: 1`) with defensive sanitizers; archived v1
  fixtures verify safe defaults. Breaking schema changes require migration + fixture update.

## 9. Decision log

| Date | Decision | Consequence |
|---|---|---|
| 2026-12-28 | Modular monolith Electron + TypeScript + pinned Swift sidecar | Renderer/main/sidecar boundaries; no service sprawl |
| 2026-12-30 | Reaffirm local-first, provider-independent architecture | Cloud providers explicit opt-in; local-only absolute copy removed |
| 2026-12-30 | Cloud inference opt-out enforced at main engine IPC | Probes/starts/model switches/commands fail closed |
| 2026-12-30 | Assistant-first human surface; full model capability; no user terminal/editor | Default settings hide engine internals; plain-language transcript/approvals; developer toggle reveals advanced controls |
| 2026-12-30 | AgentCore safe-point resume + checkpoint persistence outcomes | Interrupted turns can resume from boundary snapshots; failed pre-write snapshots refuse mutation |
| 2026-12-30 | Calm-UI copy and outbound-boundary policy are architectural | UI states what data can leave and only when enabled |

## 10. Where things live

- `DIRECTION.md` — product purpose, interaction philosophy, visual system.
- `ARCHITECTURE.md` — this authoritative technical architecture and constraints.
- `PLAN.md` — historical build phases and dated evidence log; active reliability backlog in
  `Astra.md`; evaluation playbook in `docs/AGENT-HARNESS-PLAYBOOK.md`.
- `ASSETS.md` — engine dependency and reuse inventory.
- `docs/ARCHITECTURE-REVIEW.md` — dated historical review, not current authority.
- `Astra.md` — reliability/architecture review backlog and original assessment.
