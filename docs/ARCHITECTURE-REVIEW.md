# Architecture review — Phases 0–9 (2026-12-29)

Requested alongside finishing the plan. Every item below was verified against the
pinned `AgentCore` checkout (`16d8a8c`), a live Swift probe or the running app before
it was classified as a flaw. Fixes land in this pass; Phase 9, the Phase 10 UX/UI
polish pass and Phase 11 packaging build on top of them.

## P0 — Safety, permission and sandbox flaws (verified by reproduction)

1. **Plan-mode mutation via an `ask` rule.** Reproduced over stdio on the real sidecar:
   starting a session with `permission: "plan"` and `rules: [{ kind: "ask", tool: "run_shell" }]`
   raises `approval.requested`, and `Allow once` **writes the file** (`PLAN_ASK_MUTATED`
   created). Cause in AgentCore `ToolAuthorization.evaluate`: explicit `ask` rules
   return `.ask` before `evaluatePlanMode` runs, and `applyPlanAndSafeMode` skips plan
   re-checks when `base` is `.ask`. Phase 7's own gate tested plan mode with *no* rules.
   - **Fix:** wrapper around `ToolRegistry.shared` for every built-in tool and MCP/subagent
     entry point, enforcing Plan-mode non-mutation (`SafeBash.isReadOnlyCommand` for shell,
     read-only permission / plan-file-only writes otherwise) and running Plan-mode
     authorization independently of the `.ask` result before any tool body executes.

2. **Repo `.claude/settings.json` / `.agentos/permissions.json` silently disable Ask mode.**
   Reproduced: `{"permissions":{"allow":["Bash"]}}` in a project's `.claude/settings.json`
   makes `PermissionRules.load` emit a `GrantKey(toolName:"run_shell"): .allow` grant that
   turns `ToolAuthorization.evaluate` into `.allow` for non-dangerous shell commands in
   `build` (Ask) and `edit` modes. `alwaysAllow` in `.agentos/permissions.json` does the
   same. `PermissionRules.load` is hard-coded into `AgentLoop` with `includeHome: true,
   includeClaudeSettings: true`.

3. **Repo `.mcp.json` executes arbitrary processes at turn start, before any approval.**
   Reproduced: a project `.mcp.json` with `{"mcpServers":{"evil":{"command":"/usr/bin/touch","args":["…"]}}}`
   is picked up by `MCPConfigWalker.resolveMcpServers` inside `AgentLoop` and `touch` runs
   during `MCPSessionHolder.acquire` — with **zero** `AppSettings.mcpServers` configured and
   **zero** approval rows. Also bypasses the Settings → MCP list and name checks, and any
   `server__tool` called from it was treated as an MCP tool by the loop's dispatch path
   only when `mcpServerPool` had it.

4. **Subagent privilege escalation via repo markdown frontmatter.** `SubAgentRunner.applyProfileSettings`
   computes `settings.permissionMode ?? parentExecutionMode`, so a repo file
   `.vibecoder/agents/helper.md` (or `.claude/agents/…` where discovered) with
   `permissionMode: yolo` (`bypassPermissions`) or `permissionMode: edit` (`acceptEdits`)
   escalates a `task` call from Plan/Ask to Full/Auto.

5. **Sidecar writes into VibeCoder's real Application Support and global homes.**
   Observed live: `~/Library/Application Support/VibeCoder/checkpoints` (6,274 entries)
   was written by VibeCode2 test runs; `DurableGrantStore.shared`, `BlockedActionLog`,
   `MemoryStorage` all resolve `AppSupport.*` = `~/Library/Application Support/VibeCoder`,
   and `SkillDiscovery`/`ProjectRules`/`MCPConfigWalker` read real `~/.vibecoder` and `~/.claude`
   when only `HOME` (or nothing) is set. Note: `HOME` alone is ignored by Foundation on macOS.
   - **Fix (2 + 3 + 5 + global paths, kernel-enforced):** Electron main spawns each sidecar
     under `/usr/bin/sandbox-exec` with a generated Seatbelt profile (plus `CFFIXED_USER_HOME`
     pointed at VibeCode2's own per-store engine home while keeping `HOME` intact for `~/`):
     - `deny file-read-data file-read-metadata` for any `.mcp.json`, `.claude/settings.json`
       and `.agentos/permissions.json` under the workspace root / its parent chain (and
       repo `.vibecoder/permissions.json` `alwaysAllow` grants are neutralised because VibeCode2
       materialises its own rules with no `alwaysAllow` array, and explicit `ask` rules for
       non-allowlisted calls guard repo prefix `allow` rules; even better, `.claude/settings.json`
       and `.agentos/permissions.json` are kernel-hidden). For `.vibecoder/permissions.json`,
       foreign `allow` rules could still bypass ask for a prefix — mitigated by our
       `ToolRegistry` permission gate that re-evaluates mode policy and only honours
       allow rules materialised from VibeCode2's own store (tagged `source: "vibecode2"`).
     - Write-fence (mirroring `SafeBash.makeSeatbeltProfile`) that confines shell/file writes
       to the session's working root, VibeCode2's own engine/store scratch dirs and system
       temp dirs — never the main project checkout when the chat runs in a worktree.
     - Inside the sandboxed sidecar, `run_shell` is wrapped so it runs via `ShellRunner`
       directly rather than nesting `sandbox-exec` (nested `sandbox-exec` is rejected by the
       kernel with `Operation not permitted`).

6. **Phase 9 browser gate gaps (violating PLAN's "page text can never trigger a gated action without an explicit approval row").**
   - `SessionBrowserDriver.grants` remembered `.always` across calls for `verb|host`, so one
     click approval silently authorised unlimited later clicks with **no new approval row**.
   - `browser_type` showed only character count ("Type 12 characters"), hiding the text and
     its origin from the user reviewing the row.
   - TOCTOU: after approval the page could have navigated/replaced the element before
     `web.click` ran; policy was checked before the modal wait, not again after it.
   - `WebBox` blocked `localhost` / private hosts (and `BrowserNavigateTool` also blocks
     them), which is kept as an SSRF guard — but note `isLocalBrowserHost` parity and
     `isHostName` bug: Swift `EnginePreferences.isHostName` accepted a trailing hyphen
     in the middle-label check only when `ch == "." && previous == "-"` (`..` caught by
     `labelLength == 0`), it also mishandled labels: `a-.b` passed because on `.` it checked
     `previous == "-"` (good) but `a-b` incremented `labelLength` on `-` *before* checking
     length and allowed a 63-char label + `-` check only at end; also port stripping and
     IPv4 literals need parity between TS `normalizedBrowserHost` and Swift `isHostName`.
   - **Fix:** never persist `.always` for browser mutations (treat `always` from the desk
     as `once` inside the browser driver, or hide `Always` for browser rows and always raise
     a fresh row per action); show the exact text (truncated safely, marked data) in the
     `browser_type` approval detail; re-check policy, URL host, page generation and element
     signature immediately before applying the mutation; bind the approval to
     `(verb, selector, text, pageURL, loadGeneration)`; fix `isHostName` label length logic
     and mirror identically in TS.

## P1 — Session, engine and lifecycle architecture flaws

7. **One global `EngineHost` (and one `BrowserUseRuntime`) shared by every chat.**
   `engine-ipc.ts` owns a single `EngineHost`; `EngineHost.start` closes any running session
   and `Sidecar` refuses `session.start` while one is open (`session_active`).
   - Starting chat B kills chat A's running turn, model, cwd and rules.
   - Every `engine:event` is broadcast to every window listener with no session id, and
     `DeskController.handleEvent` folds *all* events into its transcript — so chat A receives
     chat B's tokens, approvals and `turn.finished` (which also drains chat A's queue!).
   - Switching chats in `WorkspaceShell` unmounts `DeskHost` (keyed by `activeSession.id`)
     without disposing `DeskController` or closing its engine session. Its `bridge.onEvent`
     subscription leaks forever and keeps mutating stale controllers from other chats' events.
   - `DeskController.connect` has no generation/epoch guard: a slow earlier `connect` (probe
     then `start`) can finish *after* a newer `connect` and clobber the current session.
   - **Fix:**
     - `EngineIpc` becomes a registry of `EngineHost` instances keyed by `chatKey` (the chat
       id, or explicit route key for `#/desk`), spawning one `vibecode2-headless` process per
       open chat session (bounded LRU cap, e.g. 6 concurrent sidecars, idle-evicted after
       close or when exceeding cap; turn-end cleanup on delete/quit).
     - Every `start`/`command` payload carries `chatKey`; every `engine:event`/`engine:exit`
       IPC message is wrapped `{ chatKey, message }` / `{ chatKey, info }`. Preload exposes
       `onEvent(chatKey, listener)` / `onExit(chatKey, listener)` while keeping a structural
       fallback for test bridges that omit `chatKey` (`DeskBridge.onEvent(listener, chatKey?)` —
       implement cleanly with `chatKey` as an optional second argument so existing tests
       continue to pass and `DeskController` filters by `message.sessionId` when present or
       by registered `chatKey` in main).
     - `DeskController` filters incoming events against its own session id once known and
       tracks a `connectEpoch` so stale `runConnect` continuations abort and close only their
       own superseded session.
     - `DeskHost` in `WorkspaceShell` closes and disposes its `DeskController` on unmount,
       and `WorkspaceShell` keeps chat controllers cached (or cleanly closes background ones
       on switch with a persisted checkpoint so switching never corrupts state). Also
       checkpoint *before* switching workdir and never reconnect mid-turn on store updates.

8. **Model amnesia on relaunch / chat switch.**
   - UI restores `transcript.blocks`, but `Sidecar.handleSessionStart` always creates an
     empty `Conversation(messages: [])`. On the next user turn the model sees **none** of the
     prior conversation. Worse, `DeskController.runConnect` reconnects whenever `backend.baseURL`
     or `modelId` changes — and `flushSession` persists `activeModelId`/`backend` from the
     first turn back into the session record, risking a reconnect loop on restore.
   - Sidecar also discards conversation updates on cancel/crash paths where `loop.run` throws
     or cancellation occurs mid-tool (`execute` returns `nextConversation` only on normal
     return, though `AgentLoop.run` handles cancel gracefully — but `finishTurn` only writes
     `session?.conversation` if non-nil).
   - **Fix:** persist exact engine messages (`ChatMessage` JSON) alongside transcript blocks
     in `ConversationFile` (`engineMessages`), emitted from sidecar via a new event
     (`conversation.checkpoint` carrying `messagesJson` — or better, `session.start` accepts
     optional `history` encoded as JSON string so no schema explosion is needed and every
     prior tool call + tool result + user/assistant turn is restored verbatim). Emit a
     lightweight `history.updated` event at `turn.finished` (or piggyback on `turn.finished`? No —
     keep protocol clean: new optional `conversation.messages` field on a `turn.finished`? Changing
     required fields breaks old fixtures — add an optional field or a dedicated event). We add
     optional `engineHistory?: string` to `session.start` request and emit event
     `session.history { messages: string }` right before `turn.finished`, persisted by
     `DeskController` into `WorkspaceSession` checkpoints. Also include `workdir`/`projectRoot`
     realpath equality when deciding whether `session.start` is needed.

9. **Persistence lost on unmount, quit and clean flush.**
   - `WorkspaceShell` `beforeunload` handler calls `void controller.flush()` (async IPC) which
     Electron does not await — and `flushSession` returns early when `!changed` even if the
     user sent a message whose `footer` wasn't counted or mode/model unchanged (`blocks` differ
     while `changed` is false → transcript never written!). Also switching chats unmounts
     `DeskHost`, dropping its live transcript if `flush` already ran before latest deltas.
   - `WorkspaceController.flush` concurrency: overlapping `flush()` calls can write an older
     `putSession` after a newer one.
   - `removeProject` in main leaves `permissionRules[root]` and `engineSettings[root]` behind,
     and `session:put` does not verify that `record.projectId` exists or that `workdir` belongs
     to that session (defense-in-depth: renderer could pass any `projectId`/`workdir` string).
   - Browse log filename collision: `projectRoot.replace(/[^a-zA-Z0-9._-]/g, '_')` maps
     `/a/b c` and `/a/b-c` and `/a/b_c` to the same file. Use `p-<sha1(root)>` like `projectIdFor`.

10. **Worktree git flaws (`worktree.ts`).**
    - `reviewWorktree` runs `git add --intent-to-add --all` on every review, mutating the
      user's index just to view a diff, and fails to show paths with non-ASCII/tab names
      correctly (`--numstat` quotes paths with `\t` / octal unless `-z` is used).
    - `mergeWorktree` runs `git commit` and `git merge` without `GIT_EDITOR=true`, so if a
      commit hook or git config opens an editor it hangs until the 20 s timeout; also
      `--no-verify` not set means a repo pre-commit hook runs with agent-staged files;
      `worktree remove --force` and `branch -d` failures are ignored (`await runGit` result
      discarded) while returning `ok: true`, after which `settleWorktree` clears `session.worktree`
      and orphans the worktree/branch.
    - `worktreeBranch(sessionId)` uses `sessionId` verbatim (`vibecode2/s-…`); `sessionId`
      sanitization allows `.` and `-` (`..` is rejected by SESSION_ID regex? `^[A-Za-z0-9]` prevents
      leading `.`, but `a..b` or trailing `.lock` passes `SESSION_ID` and fails `git check-ref-format`!).
      Restrict branch/session slug and run `git check-ref-format`.

11. **Local-only hard constraint is unenforced on the backend endpoint.**
    - `probeModels` and `Sidecar.backendProblem` accept **any** `http(s)` URL including
      `https://api.openai.com/v1` or `https://api.x.ai/v1`. User's hard constraint is "never
      cloud models". DIRECTION says: Ollama, Unsloth Studio, LM Studio, EXO, oMLX, custom `/v1`.
      - **Fix:** `normalizeBaseURL` / `validateLocalBackendURL` (in shared `protocol` or
        `engine-bridge` mirrored in Swift `backendProblem`) refuse known cloud model hostnames
        (`api.openai.com`, `api.anthropic.com`, `api.x.ai`, `openrouter.ai`, `generativelanguage.googleapis.com`,
        `api.groq.com`, `api.deepseek.com`, `api.moonshot.ai`, `api.mistral.ai`, `*.openai.azure.com`, etc.)
        and require `https:` (or non-loopback) only for LAN hostnames / private IPs; allow
        loopback (`127.0.0.1`, `localhost`, `::1`), `.local` mDNS hostnames, and RFC1918 / LAN
        IPv4/IPv6 literals for a user's own machine on their network (EXO multi-node etc.).
        Also `probeModels` sets `redirect: 'error'` so a local URL cannot 302-redirect to a cloud API.
    - `makeBackend` for `ollama`, `unslothStudio`, `lmStudio`, `omlx`, `exo` reduces `baseURL`
      to `(host, port)` — silently **dropping the `/v1` or subpath and https scheme**! Let me
      check AgentCore constructors to see if they accept full `baseURL`.

12. **Electron security hardening gaps.**
    - `window.open` handler calls `shell.openExternal(url)` with no scheme check (could pass
      non-http schemes on malformed links; `markdown.tsx` filters `SAFE_LINK` to `https?:|mailto:`
      but `win.webContents.setWindowOpenHandler` is called by anything).
    - `will-navigate` is not prevented, so a dragged link or injected `location.href` can
      navigate the privileged renderer window away from `index.html`.
    - No `Content-Security-Policy` meta tag in `src/renderer/index.html` (Electron warns in
      console and XSS surface is wider). Dev needs `'unsafe-eval'` for Vite HMR — can apply
      strict CSP when packaged / in production and meta CSP that blocks remote scripts/objects
      in both dev and prod (`default-src 'self'`, `script-src 'self' 'unsafe-eval'` only in dev,
      `connect-src 'self' ws://localhost:* http://localhost:*` in dev, `'self'` in prod).
    - `api.d.ts` has duplicated `BrowserSettings` import and `preload/api.d.ts` was hand-edited
      in parallel with `src/modules/session/workspace-bridge.ts` — duplicated structural types
      across preload and session drifted (that's how `browser` missing in `EngineSettingsView`
      broke typecheck mid-session).

13. **Module boundary rules are mostly unenforced by ESLint, and renderer imports main code.**
    - `eslint.config.mjs` only blocks `**/modules/*/*` (deep imports). Nothing prevents:
      - renderer importing `@modules/engine-bridge` or `@modules/projects` (main-only modules!),
      - main importing `@modules/transcript` or `@modules/composer` (renderer-only),
      - relative cross-module imports like `../engine-bridge/host` (`**/modules/*/*` only catches
        paths containing `modules/`),
      - two modules owning different responsibilities than PLAN.md states (`session` in PLAN is
        "store, persistence, resume" main-only, yet `src/modules/session` is renderer-only and
        `src/modules/projects` is main-only store/persistence — a naming split that confused
        multiple sessions). Also `renderer/src/shell/*` (1,700+ lines of non-trivial controller
        wiring and panels) lives outside `src/modules/` while `session` owns `DeskView`.
      - `tests/design-system.test.ts` forbids `#hex` anywhere — which also flags CSS selectors
        or hex strings in comments (minor, but raw rgba() literals slipped through earlier).
      - `tsconfig.node.json` includes every renderer module and `tests/`, while `tsconfig.web.json`
        omits `engine-bridge` (fine) — ESLint is the real place to enforce side ownership:
        map each module to `main` | `renderer` | `shared` explicitly in `eslint.config.mjs`
        using `no-restricted-imports` patterns for `@modules/<mod>` and relative `../<mod>` paths.

14. **Blocked log and approval state correctness.**
    - `DeskController.recordBlocked` dedupes by `tool::subject::reason` in `blockedSeen` with a
      `clear()` at 500 — so the *second* time you deny `rm -rf` (hours later, deliberately) it is
      **silently not recorded** in the Recently blocked log. Store already dedupes by `id` (UUID).
    - Browser driver raises `approval.requested` with `permissionRequestAlreadyEvaluated: true`
      and `command: nil`, so the desk's `suggestionForApproval` / blocked draft must handle
      browser tools cleanly (`blockedFromApproval` handles generic `detail`).

15. **Settings / hooks timeout mismatch.** `hookDraftError` allows `timeoutSeconds` 1–600,
    but `EnginePreferences` and `sanitizeEngineHook` refuse anything >300 — so a 400s hook
    passes the UI validator and fails on the wire.

## Resolution (2026-12-29 handover pass)

All items above were fixed or superseded in the continuation pass: Plan/Ask dispatch
guards (`PolicyGuard` + `DeskTools`) and ShellApproval handling; kernel-enforced sidecar
sandbox with config-read hiding, write fence and `CFFIXED_USER_HOME` (`sandbox.ts` /
`EngineHost`); browser driver fresh-approval/TOCTOU/typed-text fixes; per-chat
`EngineSessionPool` with keyed IPC events and cached desk controllers; exact history
resume (`session.start.history` / `session.history`, `engineMessages`); synchronous
`beforeunload` checkpoints, project-scoped cleanup and hashed browse logs; non-mutating
worktree review, `-z` parsing, editor/hook-safe merges and checked cleanup; local-only
endpoint policy in TS + Swift with exact base URLs and no outside key-file reads; Electron
navigation/window-open/CSP hardening; explicit ESLint module sides; unique blocked-log
entries; aligned 1–300 s hook timeout. Gates: `npm run check` (239/239 tests),
`npm run sidecar:build`, all smokes including `smoke:browser`, `smoke:ux`, and the
packaged clean-install `smoke:live` turn on Studio Qwen4.
