# VibeCode2 — asset manifest (from VibeCoder)

Decision (2026-12-28): **VibeCode2** is a new Electron + TypeScript desktop client with
VibeCoder's `AgentCore` (Swift) as the engine sidecar. Local-first: local inference
remains the default; named cloud providers are explicit opt-in. VibeCoder stays the engine
source and reference, pinned as a package dependency (not edited in a live checkout).
Name is working until a collision check (GitHub / npm / bundle ID).

**Direction, design system, modes:** [DIRECTION.md](./DIRECTION.md) · **Build plan:**
[PLAN.md](./PLAN.md). This manifest is the inventory; those two files say what it means
and in what order it becomes an app.

Engine root: `/Users/maxkongerskov/Vibecoder/Sources/AgentCore/` (MIT).

---

## 1. Bring verbatim — runs in the Swift sidecar, no rewrite

| Area | Location | Notes |
|---|---|---|
| Agent loop | `Sources/AgentCore/Agent/`, `Loop/` (`LoopHeadlessTurn`, `LoopModels`, `LoopSessionMode`, `LoopStore`, `ProductCodingLoop`, `ProjectVerifyCommand`) | `AgentLoop` is the turn engine; do not grow it in place. |
| Event stream | `Events/AgentEvent.swift`, `Events/EventStreamProvider.swift` | Fine-grained: `textDelta`, `thinkingDelta`, `toolStarted/Updated/Finished`, `turnStarted`, `iterationStarted`, `stepStarted/Finished`, `userMessage`, `finished`… This is the **basis of the wire protocol** (§2). |
| Tools (~36 builtins) | `Tools/Builtins/` — Read, Write, Edit, TextEdit, ApplyPatch, Delete, Move, CreateDirectory, ListDirectory, Glob, Grep, CodeSearch, FindSymbol, Git, RunShell, Notebook, Plan, PlanMode, AskUser, Memory*, LoadSkill, ToolSearch, Task, SendMessage, Cron, MonitorJobs, WebSearch, FetchURL, FetchRSS, AppleDocs, XcodeBuild, XcodeProjectEditor, RestoreCheckpoint, ReadSessionContext, Porting | Plus registry machinery: `Tools/ToolRegistry`, `ToolOffer`, `ToolDefinition`, `ToolClassification`, `ToolCallGrouping`, `ToolSnapshotTruncation`, `IdenticalConsecutiveToolCall`, `MutationReview`, `PathConfinement`. |
| Backends (the LLM-first core) | `Backends/` — `OllamaBackend`, `UnslothStudioBackend`, `LMStudioBackend`, `EXOBackend` + `EXOCatalog`, `OMLXBackend` + `OMLXModelManager`, `OpenAICompatibleBackend` + `Client`, `XAIBackend`, `RetryPolicy`, `SSEStreamDecoder`, `ModelContextLengthResolver`, `ChatCompletionsWireAssembly`, `DoomLoopDetector` | Native OpenAI `/v1` — keep exactly this. Catalog/metadata: `Catalog/ThinkingCapability`. |
| Context / compaction | `Context/`, `Compaction/` (`FullReplaceCompactor`, `CompactionRestoration`) | **Bring as candidate, not as trusted** — see §5. |
| Permissions | `Permissions/` (`DurableGrantStore`), `Safety/`, plus the rule grammar (G3-T1) | Modes plan/build/edit/yolo; plan enforced read-only at dispatch. |
| Hooks | `Hooks/HookConfigStore`, `HookDispatcher` + CC-compatible event names/matcher (G1) | External `.claude` hook scripts stay interchangeable. |
| Worktree isolation | `Worktree/WorktreeService`, `WorktreeDiffParser` | Git-bound project → isolated worktree by default; merge/discard user-driven. |
| State & memory | `Conversation/`, `Persistence/`, `Project/`, `Memory/`, `Notes/`, `Skills/`, `Tasks/`, `CodeIndex/`, `LSP/`, `MCP/`, `Diagnostics/` (wire transcript) | Persistence path must become VibeCode2-owned (currently `~/Library/Application Support/VibeCoder/conversations/`). |
| Headless entry reference | `Sources/VibeCoderCLILib/` (`TurnRunner`, `EventPrinter`, `TTYApprovals`, `REPL`) | Reference for a new sidecar entry point (event stream out, tool approvals in). |
| Test value | `Tests/AgentCoreTests` | Ported as the regression floor for the sidecar build. |

## 2. Bring as contract/spec (re-implement in TypeScript; do not port code)

- **Bridge protocol (new work)** — serialize `AgentEvent` to NDJSON over stdio or loopback;
  inbound: user message, approvals (shell/patch/question), mode change, model selection,
  cancel, session resume. This is the single most important contract in the project.
- Permission modes ↔ semantics, rule grammar (S4 corpus), recently-blocked log.
- Hook event names + config keys (CC-compatible).
- Wire transcript / audit JSONL format (G2) and the `docs/parity-wip/*.md` contract docs.
- Worktree lifecycle semantics (naming, merge/discard, diff shape).
- Compaction boundary records + restoration package fields (G4).
- Model capability metadata: context length, thinking support, tool-call parsing quirks.
- Working discipline: `docs/RELEASE_BAR.md` evidence rows; architecture claim freeze (§1 /
  §17); `docs/PARITY_WITH_CLAUDE_CODE.md` as the CC-mechanics spec index.

## 3. Redesign from scratch — the reason VibeCode2 exists

Direction: **"Warm Instrument"** — Claude Desktop's editorial calm, with the precision of a
well-lit instrument panel (live state, duration, tokens). Full system in DIRECTION.md §4–§6.

- **Transcript renderer**: incremental markdown (stable under append, no reflow jitter),
  code blocks with authored typography, patch/diff previews, tool-call cards,
  reasoning blocks, compaction divider, artifacts. Built against fixture transcripts.
- **Live instrument** (must): state word, turn timer, token odometer, tok/s, context meter,
  turn footer — derived from `AgentEvent` (`usage`, `textDelta`, `thinkingDelta`,
  `toolStarted/Finished`, `buildPassed/Failed`, `pendingQuestion`, `approvalRequested`,
  `contextCompacted`, `finished`, `error`). Modes: **Think** (`ThinkingEffort`
  off/low/medium/high/max), **Verbose** (Quiet/Standard/Verbose), **Focus** (workspace
  mode), **Permission** (plan/build/edit/yolo).
- **Original design system**: new palette (paper/ink, Signal ultramarine accent), type
  triple (Newsreader serif voice + Instrument Sans UI + Geist Mono code), spacing, motion
  tokens. Not the Unsloth skin (no theme emulation). Keep only lessons: one flat fill + one
  border per surface, consistent corner radii, deliberate hierarchy.
- **Layout & controls**: composer (model picker, mode chip, effort picker, context meter,
  queue bar), sidebar/nav, chat header, settings (grouped, far fewer than 14 panes),
  sheets: patch review, worktree review, shell approval, question card, permissions,
  command palette, find-in-task, plan card.
- **Browser**: replace WKWebView `BrowserUse/` with the agent-browser sidecar (CDP,
  a11y-tree snapshots, isolated profile, domain allow-list, our policy gate).
- **Approval coordinators** in `App/Services/` (PatchReview, PlanApproval, ShellApproval,
  UserQuestion, BrowserUseRegistration…) → become TS UI state + protocol messages.

## 4. Leave behind

- `App/` SwiftUI layer: all `Views/`, `ViewModels/` (`ChatViewModel` 2,911 lines),
  `Theme/` (Unsloth emulation), Xcode project shell, `ZCode*` named views.
- Computer-use (`ComputerUse/`, AppKit/vision-bound): implemented separately in VibeCode2
  via a policy-gated MCP/CUA adapter; do not link the SwiftUI implementation.
- CloudBots stub — superseded by VibeCode2's opt-in remote gateways (local-first, separately configured).
- `LocalAPIServer` / Xcode Intelligence proxy (`Server/`, port 11435) — VibeCode2 provides
  its own authenticated loopback local API/ACP surface instead of linking this server.
- `RemoteControlServer` — optional, separately enabled/authenticated loopback integration.

## 5. Risks & gates before trusting

1. **Protocol**: `AgentEvent` is Swift-only today; no session-level stream protocol exists
   (LocalAPIServer is an OpenAI `/v1` proxy, not an agent stream). Define before any UI.
2. **Compaction**: user called it questionable — eval retained quality against full
   context over a fixture set before trusting the restoration package.
3. **Persistence**: new conversation store, or import from VibeCoder's folder.
4. **Parity drift**: VibeCoder keeps evolving; VibeCode2 sidecar must be a pinned build
   of AgentCore (versioned), not a live shared tree.
5. **Naming**: collision check; pick bundle ID; separate git repo; MIT.
