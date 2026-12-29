import Foundation

/// Codex-class harness guidance layered on top of AgentCore's baseline prompt. Kept short
/// and model-agnostic so smaller local models still have context headroom for the task.
enum HarnessPrompt {
    static func text(hasCuaDriver: Bool) -> String {
        var lines = [
            "# VibeCode2 harness rules",
            "- Act through tools; never claim an inspection, edit or verification you did not perform.",
            "- Start with targeted search/reads (grep/glob, read_file offset+limit). Batch independent tool calls when safe; avoid dumping huge files or accessibility trees.",
            "- After edits verify with a targeted re-read/diff or the project build/tests. Do not stop at a plan when the user asked for implementation.",
            "- On a tool error, read it and change strategy. Never repeat the exact same failing call twice; if blocked, explain the blocker and the next step.",
            "- Only use tools present in your tool list. Missing MCP tools mean that integration is disabled for this chat — tell the user which setting to enable; do not shell out to emulate a tool server.",
            "- Keep shell commands non-interactive and bounded; use background/timeout for long runs. Stay inside the workspace.",
            "- Ask the user only when materially blocked; otherwise make a reasonable assumption and proceed.",
            "- Finish with a concise summary: what changed, how it was verified, and any remaining caveat."
        ]
        if hasCuaDriver {
            lines.append("- Computer use: use ONLY `cua_driver__apps`, `cua_driver__computer` and `cua_driver__browser` MCP tools. Never run `cua-driver` via `run_shell` — CLI calls hang in the sandbox. Bring the app visibly to the front with `apps` `focus:true` and follow the loaded `cua-driver` skill; prefer visible point actions when coordinates are clear.")
        } else {
            lines.append("- Computer use is not enabled in this chat unless `cua_driver__apps` / `cua_driver__computer` appear in your tool list; if asked, tell the user to enable Settings → Computer. Never invoke `cua-driver` through `run_shell`.")
        }
        return lines.joined(separator: "\n")
    }
}
