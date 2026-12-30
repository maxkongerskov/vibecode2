# VibeCode2 — Direction

> Working name. Lead Agent developer: Claude. Owner: Max. Established 2026-12-28.
> Engine: VibeCoder's `AgentCore` (Swift sidecar) — see [ASSETS.md](./ASSETS.md).
> Technical architecture: [ARCHITECTURE.md](./ARCHITECTURE.md). Build plan: [PLAN.md](./PLAN.md).

---

## 1. Purpose

**VibeCode2 is the desk for your own models.**

Local-first and provider-independent: your workspaces, conversations, permissions and
execution environment stay local, and inference defaults to local models. Cloud providers
are explicit opt-in with separately governed outbound-data boundaries. VibeCoder proved
the engine works (loop, tools, worktrees, permissions, hooks, compaction). VibeCode2 is
the surface that makes a local-first agent feel like a *finished instrument* rather than a
developer demo: calm, legible, and honest about what the model is doing and what it costs.

What we are not:

- Not another theme. The Unsloth restyle copied a look; VibeCode2 authors its own system.
- Not a new harness. `AgentCore` is the harness. We do not rewrite the loop.
- Not cloud-first. The default model picker is your machine: Ollama, Unsloth Studio, LM
  Studio, EXO, oMLX, custom `/v1`; named cloud providers are explicit opt-in.
- Not a Claude Desktop clone. We take its *values* — cleanliness, order, warmth, lovely
  motion and type — and build our own identity around a capability Claude Desktop does not
  centre: **live instrumentation**.

### Product stance — assistant for the human, power for the model

The human user is not assumed to write, read or edit code. VibeCode2 is the calm,
beautiful surface they talk to; the model and `AgentCore` do the full software
engineering work internally.

- **No end-user terminal or code editor.** The agent keeps `run_shell`, file edits,
  tests, LSP, MCP, browser and computer use internally; the renderer never exposes a
  terminal, file tree editor or line-by-line source editor.
- **Changes are visible at a glance.** The human sees outcomes and green/red diffs
  (Changes / patch disclosure), not raw tool arguments or command output by default.
- **Plain language first.** Tool activity is summarised as "Working on your project",
  "Updating your files", "Checking everything still works"; approvals explain what
  will happen and tuck raw commands under collapsed technical details.
- **Progressive disclosure by experience.** The default `assistant` experience shows
  AI provider, Models, Scheduled tasks, Computer use, Appearance and Shortcuts.
  Engine controls (Tools, Hooks, Skills, MCP, Agents, Remote, Plugins, Memory,
  Browser, permission rules, diagnostics) live behind Settings → Developer tools.
- **Capability never shrinks.** Hiding a surface only hides chrome; the engine keeps
  its full coding toolset, permissions, sandbox and verification loop regardless of
  the UI experience.

## 2. Meaning of the name

- **Vibe** — building by intent: you say what you want, the model in the latent space does
  the rest. Vibe coding, taken seriously.
- **Code** — the craft; the thing that ships.
- **2** — the second take. Same engine, new surface. VibeCoder was the prototype; this is
  the product.

Tagline candidates (pick one before the first public commit):

1. *The desk for your own models.*
2. *Local models, properly seated.*
3. *A calm workbench for local code.*

## 3. Design direction — "Warm Instrument"

One sentence: **Claude Desktop's editorial calm, with the precision of a well-lit
instrument panel.**

Two halves, deliberately in tension:

- **Warm** — paper surfaces, serif voice, hairline borders, generous space, quiet chrome.
  This is the Claude Desktop inheritance. It makes the app pleasant to sit in for hours.
- **Instrument** — the live state of the run (state word, elapsed time, tokens, tok/s,
  context meter) is always visible, typographically precise, and beautifully animated.
  This is ours. Claude Desktop keeps its telemetry hidden; VibeCode2 makes it a
  first-class element without turning the screen into a dashboard.

Everything else follows from that: if an element is not **calm** or **informative**, it does
not belong on screen.

### What we take from Claude Desktop (values, not assets)

| Value | How it shows up in VibeCode2 |
|---|---|
| Cleanliness | One primary action per surface. No pill sprawl, no badges competing with prose. Chrome fades until needed. |
| Order | Fixed anatomy: sidebar → title → transcript → state line → composer. Nothing moves house between sessions. |
| Editorial type | Serif for the agent's voice; humanist sans for UI; mono for code. Real line-height and measure. |
| Considered motion | Motion explains, never entertains. 120–320 ms, one easing curve, springs only where touch happens. |
| Warm palette | Paper light theme, ink dark theme. Hairlines, not shadows. |
| Gentle copy | Plain verbs: Thinking, Working, Waiting for you, Compacting, Done. No exclamation marks. |
| Mode clarity | Model-level and view-level controls are named, placed, and remembered. |

### What we deliberately do not copy

- **Fonts.** Claude Desktop uses proprietary faces. We license open faces now (below) and
  may buy a quality licence later — never ship the same binaries.
- **Palette and wordmark.** Our own tokens; our own accent (Signal ultramarine). Similar
  warmth, different identity.
- **Anthropic copy or iconography.** Our voice, our icons.

## 4. Visual system (v0 — refined through the renderer slice)

### Color tokens

| Token | Light | Dark | Role |
|---|---|---|---|
| `surface` | `#FFFFFF` | `#18181B` | cards, composer |
| `canvas` | `#FAFAFA` | `#09090B` | window background |
| `ink` | `#18181B` | `#F4F4F5` | primary text |
| `muted` | `#71717A` | `#A1A1AA` | meta, timestamps, hints |
| `hairline` | `#E4E4E7` | `#27272A` | borders, dividers |
| `accent` (Signal) | `#3556F0` | `#8A9BFF` | focus ring, live counters, send |
| `accent-ink` | `#FFFFFF` | `#0F1020` | text on accent |

Semantic colors are separate from the brand accent and used only for state:
`ok` `#2F8F5B`, `warn` `#B9761A` (approvals), `err` `#C03A2C`, `think` `#7C6BD9` (reasoning),
`tool` `#52525B` (tool cards, neutral).

### Typography

| Role | Face (OFL) | Size / line | Notes |
|---|---|---|---|
| Agent prose / titles | **Newsreader** (or Literata) | 15.5 / 1.62 | editorial serif, the agent's voice |
| UI, user message, controls | **Instrument Sans** | 13.5 / 1.45 | humanist sans, calm |
| Code, diffs, HUD numerals | **Geist Mono** (or Commit Mono) | 12.5 / 1.55 | tabular numerals always on |

Rules: one serif voice for the agent only; `font-variant-numeric: tabular-nums` on every
counter; max measure 72ch for prose; code blocks get authored syntax colors (not the
theme's defaults). Buying a licence later (e.g. an editorial serif or UI grotesk) is fine —
the system is tokenised so the face is a one-line swap.

### Space, shape, depth

- 4-pt base; rhythm 4 / 8 / 12 / 16 / 24 / 32.
- Radii: controls 8, cards 10, composer 18, sheets 14.
- Border-first, not shadow-first: 1 px hairline; shadow only under the composer and sheets.
- One flat fill per surface — one fill + one border, never two strokes. (Lesson kept from
  the VibeCoder un-kludge.)

### Motion

| Token | Value | Used for |
|---|---|---|
| `t-fast` | 120 ms | hover, state-word crossfade |
| `t-base` | 180 ms | button press, counter roll |
| `t-slow` | 240 ms | cards entering, thinking block expand/collapse |
| `t-panel` | 320 ms | sidebar, sheets |
| ease | `cubic-bezier(0.2, 0, 0, 1)` | everything non-touch |
| send spring | stiff 380, damp 30 | composer send only |

Specific behaviours (the "lovely" parts, made cheap):

- **Streaming caret** — a 3 px accent bar that breathes (1.1 s sine) at the text edge; gone
  the moment the turn settles.
- **Token odometer** — digits roll vertically 180 ms when they change; tabular so width
  never jitters.
- **State word** — crossfades between Thinking → Writing → Running tool → Waiting for you
  → Compacting → Done; the word itself is the spinner (no spinner).
- **Thinking block** — collapsible `Thought for Ns` row; expands with a height spring, body
  in `think` color at 90% size.
- **Compaction divider** — a hairline that draws left→right in 240 ms with the summary line.
- **Reduced motion** — all of the above collapse to opacity-only.

## 5. The instrument (must-have)

`AgentCore` emits `usage(promptTokens:completionTokens:)` and every step as an
`AgentEvent`; the client stamps arrival times to get durations. The HUD is built from
that, never from estimates when real numbers exist (the context meter falls back to the
engine's chars/4 estimate only when the server does not report usage).

**Where it lives**

- **State line** (above the composer, left): state word + turn timer + active tool label,
  e.g. `Running tool · grep "tokenUsage" · 00:12`.
- **HUD pill** (title bar, right): `Σ 12.4k ↑ 3.1k ↓ · 41 tok/s · ctx 38%` — tabular,
  updates live while streaming.
- **Turn footer** (under each assistant turn, muted): duration, tokens in/out, tok/s,
  model name. One line, never more.

**State machine (derived only from `AgentEvent`)**

```
Idle ─send→ Sending ─iterationStarted→ Thinking (thinkingDelta)
     Thinking ─assistantMessage→ Writing (textDelta)
     Writing ─toolStarted→ Running <δlabel> ─toolFinished→ Writing
     Writing ─buildPassed/buildFailed→ Verifying ─→ Writing / Done
     any ─pendingQuestion | approvalRequested→ Waiting for you
     any ─contextCompacted→ Compacting ─→ previous state
     any ─finished→ Done · ─error→ Error · user cancel→ Interrupted
```

Live values: timer ticks 1 s; tokens roll on `usage` (and accumulate provisionally from
`textDelta` length ÷ ~4 only when a server gives no usage); tok/s = completion tokens ÷
stream seconds; ctx% = promptTokens ÷ model context length (from `ModelContextLengthResolver`).

## 6. Modes (must-have)

Three view/turn controls live as chips on the composer, left of Send. Each is a named mode
with a fixed meaning — no hidden combinations. Permission mode is its own chip, separate
from these, because it is a safety control.

### Think — how hard the model works (engine-level)

Maps 1:1 to `AgentCore.ThinkingEffort`: **Off · Low · Medium · High · Max**. The chip is
hidden for models `ThinkingCapability` does not recognise. While thinking, delta text
streams into the collapsible block; on finish it folds to `Thought for Ns`.

### Verbose — how much of the run is shown (surface-level)

| Level | Transcript shows |
|---|---|
| **Quiet** | prose + one-line tool receipts; reasoning collapsed to a chip; no deltas for tool output |
| **Standard** (default) | prose + tool cards (name, args summary, duration, outcome); reasoning collapsible; build-guard + compaction notices |
| **Verbose** | everything: live reasoning stream, tool args and output inline, every `info`/`stepStarted`/`hunkRecorded`/`usage` event as a row, plus the raw-event drawer |

Verbose is honest: it is a *presentation* policy, not a model prompt.

### Focus — a workspace mode (attention-level)

For long, single-purpose runs. Sidebar sleeps (reopens on hover/keyboard); transcript
narrows to the prose column; tool cards fold to the state line only; HUD collapses to a
single pill; sticky goal (pinned brief) stays at the top. Focus overrides Verbose to
*Quiet* while on — verbose detail returns when Focus is turned off. One keyboard toggle
(`⌘⇧F`).

### Permission — what the agent may do without asking (safety control)

| Chip | Engine `ExecutionMode` | Meaning |
|---|---|---|
| **Ask for approval** | `ask` | ask before every tool or internet action |
| **Approve for me** | `approve` | ask only for risky actions |
| **Run automatically** | `auto` | never ask; sandbox still applies |
| **Bypass permissions** | `full` | skip approvals and turn the sandbox off — explicit confirmation, amber chip |
| **Plan only** | `plan` | read-only, enforced at dispatch |

Defaults on a fresh session: **Think Standard, Verbose Standard, Focus off, Permission
Approve for me**. Every choice is remembered per-project. Legacy stored `yolo` values migrate
to **Bypass permissions**; YOLO is not a user-facing label.

## 7. Layout anatomy

```
┌───────────┬──────────────────────────────────────────────────────┐
│ sidebar   │  Title ▾                    HUD: 00:12 · 12.4k · 41/s │
│ 264 px    ├──────────────────────────────────────────────────────┤
│ Chats     │                                                      │
│ Projects  │   transcript — 72ch measure, centred                 │
│ Models    │   · user row (sans)                                  │
│           │   · Thought for 8s ▸                                 │
│           │   · agent prose (serif) + code blocks                │
│           │   · tool card · *receipt*                            │
│           │   · compaction divider                               │
│           │   ── turn footer: 1m 12s · 3.1k↑ 842↓ · 38 tok/s ──  │
│           ├──────────────────────────────────────────────────────┤
│           │  ● Writing · 00:12                        [Think ▾]  │
│           │  ┌────────────────────────────────────────────────┐  │
│           │  │ Ask, plan, or paste a diff…                    │  │
│           │  │ [model ▾] [Verbose ▾] [Focus] [Ask first ▾]  ⏎ │  │
│           │  └────────────────────────────────────────────────┘  │
└───────────┴──────────────────────────────────────────────────────┘
```

- Sidebar: Chats / Projects / Models only. Notes and Scheduled appear when used. Settings
  in the footer.
- Title: session name + chevron (rename, export, isolate in worktree, delete).
- No model/project/mode pills in the title bar — they live on the composer.
- Sheets (patch review, worktree review, shell approval, permissions) slide from the
  right at `t-panel`; approvals also appear as an in-thread receipt after settle.

## 8. Voice and iconography

- Verbs we use: **Thinking, Writing, Running, Verifying, Waiting for you, Compacting,
  Done, Interrupted.** Never "Reasoning…" in two places, never "Successfully!".
- Tool names title-case in receipts, lowercase in the state line (`grep`, `edit_file`).
- Icons: 1.5 px stroke, 18 px grid, custom set (not SF Symbols, not Font Awesome); a file
  icon shows extension, not brand logos.

## 9. Design authority

This file and the tokens it defines are the design authority for VibeCode2. The transcript
renderer is built from fixture transcripts and reviewed against §4–§6 before any feature
ships. Changes to tokens or mode meanings are logged at the bottom of this file with a
date and a reason.

## 9a. Token amendments

- **2026-12-28 — derived fills, syntax colours, depth.** Added `surface-hover`,
  `surface-active`, `ink-soft`, `*-soft` state fills, `code-bg`, `overlay`, `selection`,
  authored syntax colours (`syn-*`), `shadow-composer`, `shadow-sheet` and `focus-ring` to
  `tokens.css` for Phase 2 primitives and Phase 3 code blocks. Reason: primitives need
  hover/active/soft-state surfaces and code blocks need authored syntax colours; all are
  palette-derived so `tokens.css` stays the single source of raw colour.

## 10. Open decisions (owner: Max)

1. Tagline — pick one from §2. **Decided 2026-12-28 (lead, minor):** option 1,
   *The desk for your own models.*
2. Face pair — open OFL now (Newsreader + Instrument Sans + Geist Mono) or budget a paid
   licence up front? **Decided 2026-12-28 (lead, minor):** open OFL now; faces stay
   tokenised so a paid swap is a one-line change.
3. Accent — Signal ultramarine as proposed, or a warmer mark? **Decided 2026-12-28 (lead,
   minor):** Signal ultramarine as proposed.
4. Focus default — remember per project (proposed) or always start off? **Decided
   2026-12-28 (lead, minor):** remember per project; fresh projects start off, matching
   §6.
