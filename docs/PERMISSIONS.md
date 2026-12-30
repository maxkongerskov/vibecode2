# Input-card permissions (Unsloth Studio parity)

The permission menu in the composer matches Unsloth Studio's four-level model and exposes the
sandbox directly from the input card.

## Menu

Header: **Permissions** with a right-aligned **Sandbox Enabled / Disabled** toggle.
Default for new chats: **Approve for me** (Unsloth's safe default); existing stored
`build`/`edit`/`yolo` values migrate to Ask for approval / Approve for me / Bypass permissions.

| Mode | Description in the UI | Behaviour |
|---|---|---|
| **Ask for approval** | Ask before using tools or the internet | Asks before every tool call: shell, file edits, read/search/network tools and MCP. Engine `.build` handles mutations/executes; the sidecar policy adds approval rows for read-only/network calls. |
| **Approve for me** | Only ask for actions that look risky | Runs routine tools (reads, edits, ordinary shell, safe network) automatically. Asks for risky actions: credential/secret paths, privilege escalation, destructive commands, remote-script pipes and MCP tools. |
| **Run automatically** | Never ask. MCP runs outside the sandbox | No approval prompts. The sandbox setting still applies; file mutations stay confined to the workspace. If the sandbox is manually disabled, risky actions prompt first. |
| **Bypass permissions** | Skip approvals and turn the sandbox off | Requires an explicit confirmation dialog (Files / Commands / Internet warning). Shown in amber with a soft amber chip in the composer. Turns the sandbox off, removes approval prompts and lifts workspace write confinement so tools can read/change files the user's account can access. |
| **Plan only** | Read-only — mutations refused at dispatch | Retained VibeCode2 read-only planning mode (shown below a divider). |

## Sandbox behaviour

- The **Sandbox** header button toggles the sandbox immediately for the active chat, persists the
  workspace setting, and reconnects the chat's sidecar so the change takes effect on the next turn.
- Selecting **Bypass permissions** saves the previous sandbox preference and turns the sandbox off; leaving
  Bypass permissions for another permission level restores that previous sandbox setting.
- Re-enabling the sandbox while Bypass permissions is selected leaves Bypass permissions and returns to the
  previous permission mode (or Approve for me).
- With the sandbox off, `EngineHost` launches the sidecar without Seatbelt, sets
  `VIBECODE2_SANDBOX_DISABLED=1`/`VIBECODE2_SESSION_SANDBOX=0`, and `execute_code` also skips its
  nested Seatbelt wrapper. `Settings → Connection → Sandbox engine sidecar` stays in sync.
- Bypass permissions is an explicit user confirmation, never a silent fallback. Deny rules still apply.

## Implementation map

- UI: `src/modules/composer/PermissionMenu.tsx`, `Composer.tsx`, `.vc-permission-*` styles in
  `composer.css`; state/migration in `src/modules/modes/modes.ts`.
- Protocol: `ExecutionMode` includes `ask`, `approve`, `auto`, `full` alongside legacy
  `plan/build/edit/yolo` for backward compatibility.
- Sidecar policy: `Sidecar.swift` maps modern modes to AgentCore modes and installs the protocol
  permission into `DeskToolPolicy`; `DeskTools.swift` implements ask-all/risk/auto/full behaviour;
  `PolicyGuard.swift` holds the risk classifier.
- AgentCore: `ExecutionMode.full` is the explicit unrestricted mode used for Bypass permissions (and the
  engine side of Approve/Run automatically), with path-confinement and dangerous-command checks
  skipped only for that explicit mode (pinned revision `40e22f8`).
- Sandbox launch: `host.ts` honors per-session `sandbox` override and environment flags.

## Verification

- Unit tests: `tests/modes.test.ts`, `tests/composer.test.ts`, `tests/session.test.ts`,
  `tests/engine-bridge.test.ts` (Bypass permissions + sandbox disabled writes outside the workspace).
- Sidecar round-trip: `tests/sidecar-roundtrip.test.ts` (`Unsloth-style permission modes`).
- Electron smoke: `npm run smoke:permissions` opens the menu, verifies the four rows + Plan,
  toggles sandbox off/on directly from the menu, confirms Bypass permissions (and that it disables the
  sandbox), then returns to Ask for approval with sandbox restored; all pre-existing approval/plan
  flows still pass.


## macOS Full Disk Access

The agent runs with your macOS user account. macOS itself protects Desktop, Documents,
Downloads, Photos, Mail and other apps' data with TCC, so VibeCode2 asks for **Full Disk
Access** to work with files anywhere on this Mac (especially when the agent's sandbox is
off or computer use is enabled).

- **Settings → Computer use → Full Disk Access** shows live status (Granted / Needed).
- **Open Full Disk Access** deep-links straight to System Settings → Privacy & Security →
  Full Disk Access; the probe re-checks automatically when VibeCode2 regains focus.
- **Restart VibeCode2** is offered if macOS has not yet applied the switch.
- The empty desk shows a quiet notice while access is off.
- Probe implementation: `src/main/full-disk-access.ts` opens the TCC database read-only
  and closes it immediately (no data is read). Without FDA macOS fails closed with
  EPERM/EACCES without prompting.
- Full Disk Access is granted by the user in System Settings; it is never silently
  bypassed or bundled into the app. Non-macOS platforms report not applicable.
