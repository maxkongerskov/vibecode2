import AgentCore
import Foundation
import VibeCode2Protocol

/// What VibeCode2 wants this engine session to offer: which tools are on, which hooks the
/// desk runs, which skills the model may invoke, which MCP servers connect, and the memory
/// switches.
///
/// Two ways reach the engine, and both are re-read every turn, so a change lands on the
/// next turn without restarting anything:
///   • `AppSettings` fields (`toolEnabled`, `mcpServers`, `memoryEnabled`, …) — the sidecar
///     owns the `AppSettings` value it hands `AgentRunBootstrap.prepareChatRun`, so VibeCode2
///     never reads or writes VibeCoder's persisted settings.
///   • Files the desk owns — hooks (`HookDispatcher` reads its config on every tool call) and
///     the `disable-model-invocation` key in a skill's SKILL.md frontmatter, which is the only
///     per-skill switch AgentCore honours.
struct EnginePreferences: Sendable {
    /// Tool name → on/off. A missing name keeps AgentCore's own "Recommended" default.
    var tools: [String: Bool] = [:]
    var pluginTools = Set<String>()
    /// Hooks the desk wrote. The desk runs only these — see `EngineHome`.
    var hooks: [ProtocolV0.HookSpec] = []
    /// Skill name → model-invocable, remembered so a report matches what the desk asked for.
    var skills: [String: Bool] = [:]
    var mcp: [ProtocolV0.MCPServerSpec] = []
    /// The engine's own default is "memory on, consolidation on", which would write this
    /// desk's turns into VibeCoder's memory folder under Application Support. VibeCode2 keeps
    /// both off until the user asks for them; the project's own MEMORY.md is the project's
    /// file, so that stays on.
    var memory = ProtocolV0.MemorySettings(enabled: false, injectProjectMemory: true, consolidate: false)
    /// The project's browsing policy (Phase 9). Off with an empty allow-list until the user adds
    /// hosts in Settings → Browser; `allowedHosts` is the whole list, never a wildcard.
    var browser = ProtocolV0.BrowserSettings(enabled: false, allowedHosts: [])
    /// Per-app computer-use policy (Codex-style): default allow/deny plus rules that override it.
    var computerUse = ProtocolV0.ComputerUseSettings(defaultAppAccess: .allow, apps: [])

    static let maxHooks = 40
    static let maxServers = 50
    static let maxSkills = 200
    static let maxBrowserHosts = 60
    static let maxComputerUseApps = 60

    /// Tools the desk never offers: computer use needs OS permissions VibeCode2 does not ask for.
    /// The four browser verbs are not withheld in general — they exist only while this project's
    /// `browser.enabled` is on (see `applying(to:)` and `report`), and the driver is installed
    /// only then.
    static let withheldTools: Set<String> = ["screenshot", "click", "type", "scroll"]

    /// AgentCore's four browser-use verbs, in the project's "browser" tool group.
    static let browserTools: Set<String> = BrowserUseToolNames.all

    /// AgentCore's "Recommended" offer leaves `ask_user` off; protocol/v0 exposes
    /// question.asked / question.answer, so every session turns it on.
    static let alwaysOnTools: Set<String> = ["ask_user", "task", "load_skill", "web_search", "fetch_url", "apple_docs", "fetch_rss", "list_background_jobs", "monitor_jobs", "get_task_output", "wait_tasks", "kill_task", "create_pull_request", "execute_code", "project_diagnostics"]

    /* ── Wire → state ──────────────────────────────────────────────────────────── */

    /// Apply one `settings.update`. Every field carries the desk's *whole* wish list — this desk
    /// is the only client, and it keeps the list in a file it owns. So a field that arrives replaces
    /// what the engine held: an empty tool list means "no edits, back to engine defaults", and an
    /// empty skill list means every editable SKILL.md gets its key cleaned up. A patch would strand
    /// the old value forever, because the desk deliberately stops sending a switch once it matches
    /// the engine's own default.
    mutating func apply(
        _ patch: ProtocolV0.EngineSettings,
        projectRoot: URL,
        skillFiles: [String: URL]
    ) throws {
        // Browsing first: the tools block below decides whether browser-verb toggles are live.
        if let browser = patch.browser {
            self.browser = try EnginePreferences.validatedBrowser(browser)
        }

        if let toggles = patch.tools {
            guard toggles.count <= ToolOffer.catalogNames.count + EnginePreferences.maxSkills else {
                throw EngineSettingError("too many tool toggles in one update")
            }
            var next: [String: Bool] = [:]
            for toggle in toggles {
                let name = toggle.name.trimmingCharacters(in: .whitespacesAndNewlines)
                guard EnginePreferences.isToolName(name) else {
                    throw EngineSettingError("invalid tool name: \(toggle.name)")
                }
                if EnginePreferences.withheldTools.contains(name) {
                    throw EngineSettingError("\(name) is not offered by this desk")
                }
                // A browser toggle sent while browsing is off for the project is a desk that has
                // not seen the switch yet — dropped, not an error, and not remembered. The verbs
                // default on again when browsing is turned back on.
                if EnginePreferences.browserTools.contains(name), !browser.enabled { continue }
                next[name] = toggle.enabled
            }
            tools = next
        }

        if let hooks = patch.hooks {
            guard hooks.count <= EnginePreferences.maxHooks else {
                throw EngineSettingError("at most \(EnginePreferences.maxHooks) hooks")
            }
            var seen = Set<String>()
            for hook in hooks {
                let id = hook.id.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !id.isEmpty, id.count <= 120, !id.contains(":") else {
                    throw EngineSettingError("hook id must be 1–120 characters without a colon")
                }
                guard seen.insert(id).inserted else {
                    throw EngineSettingError("duplicate hook id \(id)")
                }
                let name = hook.name.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !name.isEmpty, name.count <= 120 else {
                    throw EngineSettingError("hook name must be 1–120 characters")
                }
                let command = hook.command.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !command.isEmpty, command.count <= 4000 else {
                    throw EngineSettingError("hook command must be 1–4000 characters")
                }
                if let matcher = hook.matcher, matcher.count > 200 {
                    throw EngineSettingError("hook matcher is too long")
                }
                if let timeout = hook.timeoutSeconds, timeout < 1 || timeout > 300 {
                    throw EngineSettingError("hook timeout must be 1–300 seconds")
                }
            }
            self.hooks = hooks
            try EngineHooks.write(hooks, to: EngineHome.hooksFile)
        }

        if let switches = patch.skills {
            guard switches.count <= EnginePreferences.maxSkills else {
                throw EngineSettingError("too many skill switches in one update")
            }
            var applied: [String: Bool] = [:]
            for toggle in switches.sorted(by: { $0.id < $1.id }) {
                let id = toggle.id.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                guard !id.isEmpty, id.count <= 120 else {
                    throw EngineSettingError("skill id must be 1–120 characters")
                }
                // The list carries retractions too — a skill the desk switched off and then back
                // on arrives as `enabled: true` so the key it wrote is removed again. A key the
                // owner wrote in the file by hand is never touched: it is not in this list.
                guard let file = skillFiles[id] else { continue }
                try EngineSkills.set(modelInvocable: toggle.enabled, at: file)
                applied[id] = toggle.enabled
            }
            skills = applied
        }

        if let servers = patch.mcp {
            guard servers.count <= EnginePreferences.maxServers else {
                throw EngineSettingError("at most \(EnginePreferences.maxServers) MCP servers")
            }
            var seen = Set<String>()
            for server in servers {
                let id = server.id.trimmingCharacters(in: .whitespacesAndNewlines)
                guard EnginePreferences.isServerName(id) else {
                    throw EngineSettingError("MCP server name must match ^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$")
                }
                guard seen.insert(id.lowercased()).inserted else {
                    throw EngineSettingError("duplicate MCP server \(id)")
                }
                switch server.transport {
                case .stdio:
                    let command = server.command?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                    guard !command.isEmpty, command.count <= 1000 else {
                        throw EngineSettingError("stdio MCP server \(id) needs a command")
                    }
                case .http, .sse:
                    let url = server.url?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                    guard url.hasPrefix("http://") || url.hasPrefix("https://"), url.count <= 1000 else {
                        throw EngineSettingError("MCP server \(id) needs an http(s) url")
                    }
                }
                if let args = server.args, args.count > 64 {
                    throw EngineSettingError("too many arguments for MCP server \(id)")
                }
            }
            self.mcp = servers
        }

        if let memory = patch.memory {
            self.memory = memory
        }
        if let computerUse = patch.computerUse {
            self.computerUse = try EnginePreferences.validatedComputerUse(computerUse)
        }

        // Declarative plugin bundles can ship hooks and MCP servers in plugin.json;
        // merge them after the desk's own entries (desk ids win on conflicts).
        let pluginHooks = EnginePlugins.hooks(projectRoot: projectRoot)
        for hook in pluginHooks where hooks.count < EnginePreferences.maxHooks && !hooks.contains(where: { $0.id == hook.id }) {
            hooks.append(hook)
        }
        let pluginMcp = EnginePlugins.mcp(projectRoot: projectRoot)
        for server in pluginMcp where mcp.count < EnginePreferences.maxServers && !mcp.contains(where: { $0.id == server.id }) {
            mcp.append(server)
        }
        // Plugin agents are Markdown definitions; stage them in the desk-owned engine home so
        // AgentCore's discovery can resolve them for `task` (project-local agents still win).
        EnginePlugins.syncAgents(projectRoot: projectRoot)
        if !hooks.isEmpty || !pluginHooks.isEmpty {
            try EngineHooks.write(hooks, to: EngineHome.hooksFile)
        } else if FileManager.default.fileExists(atPath: EngineHome.hooksFile.path) {
            try EngineHooks.write([], to: EngineHome.hooksFile)
        }
    }

    /* ── State → the engine ────────────────────────────────────────────────────── */

    /// The `AppSettings` this desk hands `AgentRunBootstrap` for the next turn.
    func applying(to base: AppSettings) -> AppSettings {
        var settings = base
        // Owned outright, not merged in: `ToolOffer` reads a missing key as "engine default", so a
        // tool the desk stopped mentioning has to be absent again. Merging would leave last turn's
        // value in `base` — this method runs again on every `settings.update`.
        settings.toolEnabled = effectiveExplicit
        // AgentCore's master switch: off keeps all four browser verbs out of the loop no matter
        // what the toggle map says; the project's allow-list and the driver do the rest.
        settings.browserUseEnabled = browser.enabled
        settings.mcpServers = mcp.map { EnginePreferences.serverConfig($0, computerUse: computerUse) }
        settings.memoryEnabled = memory.enabled
        settings.injectProjectMemory = memory.injectProjectMemory
        settings.dreamEnabled = memory.consolidate
        return settings
    }

    private static func serverConfig(
        _ spec: ProtocolV0.MCPServerSpec,
        computerUse: ProtocolV0.ComputerUseSettings
    ) -> MCPServerConfig {
        var env: [String: String] = [:]
        for pair in spec.env ?? [] { env[pair.name] = pair.value }
        var config: MCPServerConfig
        switch spec.transport {
        case .stdio:
            let command = spec.command ?? ""
            let args = spec.args ?? []
            // Wrap every stdio MCP server in VibeCode2's own stdio proxy. cua_driver gets the
            // per-app allow/deny policy and Codex-style confirmation metadata; every server gets
            // bounded text output and the repeat-failure guard. HTTP/SSE servers keep their
            // native transport and auth headers untouched.
            let executable = URL(fileURLWithPath: CommandLine.arguments[0]).standardizedFileURL.path
            if !command.isEmpty, FileManager.default.isExecutableFile(atPath: executable) {
                var proxyEnv = env
                if spec.id == "cua_driver", let policy = try? encodeComputerUsePolicy(computerUse) {
                    proxyEnv["VIBECODE2_CUA_POLICY"] = policy
                    proxyEnv["VIBECODE2_CUA_AUDIT"] = EngineHome.directory
                        .appendingPathComponent("cua-audit.jsonl", isDirectory: false).path
                    config = .stdio(
                        name: spec.id,
                        command: executable,
                        args: ["--cua-proxy", "--", command] + args,
                        env: proxyEnv)
                } else {
                    proxyEnv["VIBECODE2_MCP_AUDIT"] = EngineHome.directory
                        .appendingPathComponent("mcp-audit.jsonl", isDirectory: false).path
                    config = .stdio(
                        name: spec.id,
                        command: executable,
                        args: ["--mcp-proxy", "--", command] + args,
                        env: proxyEnv)
                }
            } else {
                config = .stdio(name: spec.id, command: command, args: args, env: env)
            }
        case .http:
            config = .http(name: spec.id, url: spec.url ?? "", headers: env)
        case .sse:
            config = .sse(name: spec.id, url: spec.url ?? "", headers: env)
        }
        config.enabled = spec.enabled
        return config
    }

    private static func encodeComputerUsePolicy(_ settings: ProtocolV0.ComputerUseSettings) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        let data = try encoder.encode(settings)
        guard let text = String(data: data, encoding: .utf8) else {
            throw EngineSettingError("could not encode computer-use policy")
        }
        return text
    }

    /* ── What the desk and the engine actually see ─────────────────────────────── */

    /// The `capabilities.inspect` answer: tools the engine will offer, the desk's hooks, the
    /// skills discovered for this project (the engine discovers them again every turn), the
    /// MCP servers, the memory switches, and the files behind all of it.
    func report(projectRoot: URL) -> ProtocolV0.EngineReport {
        let discovered = EngineSkills.discover(projectRoot: projectRoot)
        let files = discovered.reduce(into: [String: URL]()) { map, skill in
            if let url = skill.fileURL { map[skill.name.lowercased()] = url }
        }

        var states: [ProtocolV0.ToolState] = []
        var catalog = ToolOffer.catalogNames
        catalog.insert("execute_code")
        catalog.insert("project_diagnostics")
        catalog.formUnion(pluginTools)
        for name in catalog.sorted() {
            if EnginePreferences.withheldTools.contains(name) { continue }
            let isBrowserTool = EnginePreferences.browserTools.contains(name)
            // The browser verbs are offered only in a project whose browsing switch is on.
            if isBrowserTool, !browser.enabled { continue }
            let group: String
            if isBrowserTool {
                group = "browser"
            } else {
                group = ToolOffer.recommendedNames.contains(name) ? "core" : "extra"
            }
            states.append(ProtocolV0.ToolState(
                name: name,
                enabled: ToolOffer.isEnabled(name: name, explicit: effectiveExplicit),
                recommended: ToolOffer.recommendedNames.contains(name),
                group: group))
        }
        for name in tools.keys.sorted() where !catalog.contains(name) {
            states.append(ProtocolV0.ToolState(
                name: name,
                enabled: tools[name] ?? false,
                recommended: false,
                group: "extra"))
        }

        return ProtocolV0.EngineReport(
            tools: states,
            hooks: hooks,
            skills: discovered.map { skill in
                ProtocolV0.SkillState(
                    id: skill.name,
                    name: skill.name,
                    description: skill.description.isEmpty ? nil : skill.description,
                    scope: ProtocolV0.SkillScope(rawValue: skill.source.rawValue) ?? .project,
                    modelInvocable: skill.isModelInvocable,
                    path: skill.fileURL?.path ?? "",
                    managed: EngineSkills.isManaged(skill.fileURL, projectRoot: projectRoot))
            },
            mcp: mcp,
            memory: memory,
            browser: browser,
            computerUse: computerUse,
            files: EngineHome.descriptor(projectRoot: projectRoot, skillFiles: Array(files.values)))
    }

    /// `toolEnabled` as the engine reads it: VibeCode2's switches plus the always-on set.
    private var toolOfferExplicit: [String: Bool] {
        var explicit = tools
        for name in pluginTools where explicit[name] == nil { explicit[name] = true }
        for name in EnginePreferences.alwaysOnTools where explicit[name] == nil {
            explicit[name] = true
        }
        return explicit
    }

    /// What `AppSettings.toolEnabled` gets: the desk's switches, `ask_user` on, and while the
    /// project allows browsing the four browser verbs on unless the user switched one off.
    private var effectiveExplicit: [String: Bool] {
        var explicit = toolOfferExplicit
        if browser.enabled {
            for name in EnginePreferences.browserTools where explicit[name] == nil {
                explicit[name] = true
            }
        }
        return explicit
    }

    // MARK: - browsing policy

    /// Validate and normalise a browsing policy from the desk: lowercase hostnames, exact match,
    /// no wildcards, deduplicated and sorted so the same list always compares equal.
    static func validatedBrowser(_ settings: ProtocolV0.BrowserSettings) throws -> ProtocolV0.BrowserSettings {
        guard settings.allowedHosts.count <= maxBrowserHosts else {
            throw EngineSettingError("at most \(maxBrowserHosts) browser hosts")
        }
        var seen = Set<String>()
        var hosts: [String] = []
        for raw in settings.allowedHosts {
            guard let host = normalizedHost(raw) else {
                throw EngineSettingError("not a browser hostname: \(raw)")
            }
            if seen.insert(host).inserted { hosts.append(host) }
        }
        return ProtocolV0.BrowserSettings(enabled: settings.enabled, allowedHosts: hosts.sorted())
    }

    // MARK: - computer-use app policy

    /// Validate and normalise a per-app computer-use policy: bounded rules, one outcome per
    /// app (first wins), trimmed identifiers without control characters.
    static func validatedComputerUse(_ settings: ProtocolV0.ComputerUseSettings) throws -> ProtocolV0.ComputerUseSettings {
        guard settings.apps.count <= maxComputerUseApps else {
            throw EngineSettingError("at most \(maxComputerUseApps) computer-use app rules")
        }
        var seen = Set<String>()
        var rules: [ProtocolV0.ComputerUseAppRule] = []
        for rule in settings.apps {
            let app = rule.app.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !app.isEmpty, app.count <= 200,
                  !app.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7f }) else {
                throw EngineSettingError("computer-use app rule must name an app (1–200 characters)")
            }
            if seen.insert(app.lowercased()).inserted {
                rules.append(ProtocolV0.ComputerUseAppRule(app: app, access: rule.access))
            }
        }
        return ProtocolV0.ComputerUseSettings(
            defaultAppAccess: settings.defaultAppAccess,
            apps: rules)
    }

    /// A hostname as the allow-list stores it: trimmed, lowercase, `[a-z0-9.-]` labels only.
    static func normalizedHost(_ raw: String) -> String? {
        let host = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return isHostName(host) ? host : nil
    }

    static func isHostName(_ name: String) -> Bool {
        guard !name.isEmpty, name.count <= 253 else { return false }
        var labelLength = 0
        var previous: Character = "."
        for ch in name {
            if ch == "." || ch == "-" {
                // A label cannot be empty, cannot start or end with a hyphen, and is at most 63.
                if labelLength == 0 || ch == "." && previous == "-" { return false }
                if ch == "." { labelLength = 0 } else { labelLength += 1 }
            } else if (ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9") {
                labelLength += 1
            } else {
                return false
            }
            guard labelLength <= 63 else { return false }
            previous = ch
        }
        return labelLength > 0 && previous != "-"
    }

    /// Skill files this desk may edit, keyed by lowercased skill name.
    static func editableSkillFiles(projectRoot: URL) -> [String: URL] {
        EngineSkills.discover(projectRoot: projectRoot).reduce(into: [String: URL]()) { map, skill in
            if let url = skill.fileURL, EngineSkills.isManaged(url, projectRoot: projectRoot) {
                map[skill.name.lowercased()] = url
            }
        }
    }

    private static func isToolName(_ name: String) -> Bool {
        guard !name.isEmpty, name.count <= 80 else { return false }
        return name.allSatisfy { $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" || $0 == "." }
    }

    /// AgentCore's own MCP name rule: `^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$`.
    static func isServerName(_ name: String) -> Bool {
        guard let first = name.first, name.count >= 1, name.count <= 64 else { return false }
        guard first.isLetter || first == "_" else { return false }
        return name.allSatisfy { $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" }
    }
}

enum EnginePlugins {
    static let maxPlugins = 50
    static let maxManifestBytes = 128 * 1024
    static let maxAgentBytes = 64 * 1024
    static let maxStagedAgents = 300
    static let managedAgentPrefix = "vibecode2-plugin-"

    /// Canonical filesystem path (resolves symlinks) for containment checks.
    static func canonical(_ url: URL) -> String {
        var buffer = [CChar](repeating: 0, count: Int(PATH_MAX))
        if realpath(url.path, &buffer) != nil { return String(cString: buffer) }
        return url.standardizedFileURL.path
    }

    static func isInside(_ path: String, _ root: String) -> Bool {
        path == root || path.hasPrefix(root.hasSuffix("/") ? root : root + "/")
    }

    /// Same bundle-id rule as main: `^[a-z0-9][a-z0-9_-]{0,63}$`.
    static func isPluginID(_ name: String) -> Bool {
        guard !name.isEmpty, name.count <= 64 else { return false }
        var first = true
        for scalar in name.unicodeScalars {
            let v = scalar.value
            let alphaNum = (v >= 97 && v <= 122) || (v >= 48 && v <= 57)
            if first {
                guard alphaNum else { return false }
                first = false
            } else {
                guard alphaNum || v == 45 || v == 95 else { return false }
            }
        }
        return true
    }

    /// Regular plugin directories confined to the project (no symlinked escapes, bounded count).
    static func pluginDirs(_ projectRoot: URL) -> [URL] {
        let root = projectRoot.appendingPathComponent(".vibecoder/plugins", isDirectory: true)
        let fm = FileManager.default
        let projectCanonical = canonical(projectRoot)
        guard isInside(canonical(root), projectCanonical) else { return [] }
        guard let entries = try? fm.contentsOfDirectory(
            at: root, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]) else { return [] }
        var out: [URL] = []
        for entry in entries.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
            let name = entry.lastPathComponent
            guard isPluginID(name) else { continue }
            guard let attrs = try? fm.attributesOfItem(atPath: entry.path),
                  (attrs[.type] as? FileAttributeType) == .typeDirectory else { continue }
            guard isInside(canonical(entry), projectCanonical) else { continue }
            out.append(entry)
            if out.count >= maxPlugins { break }
        }
        return out
    }

    static func manifest(_ dir: URL) -> [String: Any]? {
        let file = dir.appendingPathComponent("plugin.json", isDirectory: false)
        let fm = FileManager.default
        guard let attrs = try? fm.attributesOfItem(atPath: file.path),
              (attrs[.type] as? FileAttributeType) == .typeRegular,
              let size = attrs[.size] as? NSNumber,
              size.intValue <= maxManifestBytes else { return nil }
        guard isInside(canonical(file), canonical(dir)) else { return nil }
        guard let data = try? Data(contentsOf: file),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return root
    }

    private static func decode<T: Decodable>(_ type: T.Type, key: String, projectRoot: URL) -> [T] {
        var out: [T] = []
        for dir in pluginDirs(projectRoot) {
            guard let root = manifest(dir),
                  let raw = root[key],
                  let list = raw as? [[String: Any]] else { continue }
            for item in list {
                if let itemData = try? JSONSerialization.data(withJSONObject: item),
                   let decoded = try? JSONDecoder().decode(T.self, from: itemData) {
                    out.append(decoded)
                }
            }
        }
        return out
    }

    static func hooks(projectRoot: URL) -> [ProtocolV0.HookSpec] {
        Array(decode(ProtocolV0.HookSpec.self, key: "hooks", projectRoot: projectRoot).prefix(EnginePreferences.maxHooks))
    }

    static func mcp(projectRoot: URL) -> [ProtocolV0.MCPServerSpec] {
        Array(decode(ProtocolV0.MCPServerSpec.self, key: "mcp", projectRoot: projectRoot).prefix(EnginePreferences.maxServers))
    }

    /// Stage plugin-provided agents under the desk-owned engine home's `.vibecoder/agents/`
    /// so AgentCore's `AgentDefinitionDiscovery` sees them from the home scan. Files carry a
    /// fixed prefix and are reconciled on every settings apply; project-local agents win by
    /// discovery order. Only regular, bounded, parseable Markdown inside the bundle is staged.
    static func syncAgents(projectRoot: URL) {
        let fm = FileManager.default
        let agentsDir = EngineHome.directory.appendingPathComponent(".vibecoder/agents", isDirectory: true)
        var staged: [(name: String, data: Data)] = []
        var seen = Set<String>()
        for dir in pluginDirs(projectRoot) {
            let pluginID = dir.lastPathComponent
            let pluginCanonical = canonical(dir)
            let agentsRoot = dir.appendingPathComponent("agents", isDirectory: true)
            guard isInside(canonical(agentsRoot), pluginCanonical) else { continue }
            guard let entries = try? fm.contentsOfDirectory(
                at: agentsRoot, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]) else { continue }
            let agentsCanonical = canonical(agentsRoot)
            for file in entries.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
                guard staged.count < maxStagedAgents else { break }
                guard file.pathExtension.lowercased() == "md" else { continue }
                guard let attrs = try? fm.attributesOfItem(atPath: file.path),
                      (attrs[.type] as? FileAttributeType) == .typeRegular,
                      let size = attrs[.size] as? NSNumber,
                      size.intValue <= maxAgentBytes else { continue }
                guard isInside(canonical(file), agentsCanonical) else { continue }
                guard let data = try? Data(contentsOf: file),
                      let text = String(data: data, encoding: .utf8),
                      let definition = AgentDefinitionDiscovery.parse(markdown: text, fileURL: file) else { continue }
                let key = definition.name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                guard isPluginID(key), seen.insert(key).inserted else { continue }
                staged.append(("\(managedAgentPrefix)\(pluginID)-\(key).md", data))
            }
        }
        let desired = Set(staged.map { $0.name })
        if let existing = try? fm.contentsOfDirectory(at: agentsDir, includingPropertiesForKeys: nil) {
            for url in existing {
                let name = url.lastPathComponent
                guard name.hasPrefix(managedAgentPrefix), name.hasSuffix(".md"),
                      !desired.contains(name) else { continue }
                guard isInside(canonical(url), canonical(agentsDir)) else { continue }
                try? fm.removeItem(at: url)
            }
        }
        guard !staged.isEmpty else { return }
        do {
            try fm.createDirectory(at: agentsDir, withIntermediateDirectories: true)
            for item in staged {
                let target = agentsDir.appendingPathComponent(item.name, isDirectory: false)
                try? item.data.write(to: target, options: .atomic)
            }
        } catch {
            // Best effort: a staging failure leaves the built-in catalog intact.
        }
    }
}

struct EngineSettingError: Error, Sendable {
    let message: String
    init(_ message: String) { self.message = message }
}

/// Where the desk keeps the engine-facing files it owns.
///
/// AgentCore loads *user-scope* hooks from `~/.vibecoder/hooks/` and project-scope hooks only
/// when `allowProjectFileHooks` is on. VibeCode2 points the engine's hooks home at its own
/// folder and leaves the project opt-in untouched, so the desk runs exactly the hooks the desk
/// wrote — never a repo's or VibeCoder's.
enum EngineHome {
    static let environmentKey = "VIBECODE2_ENGINE_HOME"
    static let hookSource = "vibecode2"

    static var directory: URL {
        if let raw = ProcessInfo.processInfo.environment[environmentKey], !raw.isEmpty {
            return URL(fileURLWithPath: raw).standardizedFileURL
        }
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent("Library/Application Support", isDirectory: true)
        return base.appendingPathComponent("VibeCode2/engine", isDirectory: true)
    }

    static var hooksFile: URL {
        directory.appendingPathComponent(".vibecoder/hooks/hooks.json", isDirectory: false)
    }

    /// One call per process: create the desk's hooks folder and redirect the engine's
    /// user-scope hooks home to it. The sidecar serves a single session, so this is safe.
    static func configure() throws {
        try FileManager.default.createDirectory(
            at: hooksFile.deletingLastPathComponent(), withIntermediateDirectories: true)
        HookDispatcher.setHooksHomeDirectoryOverride(directory)
        // Only the desk's own hooks run. A repo cannot opt project hooks in with a marker file
        // or environment variable.
        HookDispatcher.setAllowProjectFileHooksOverride(false)
    }

    /// The paths behind the settings surface, with what exists right now.
    static func descriptor(projectRoot: URL, skillFiles: [URL]) -> [ProtocolV0.EngineFile] {
        let fm = FileManager.default
        func exists(_ url: URL) -> Bool { fm.fileExists(atPath: url.path) }
        let home = FileManager.default.homeDirectoryForCurrentUser
        var files: [ProtocolV0.EngineFile] = [
            ProtocolV0.EngineFile(kind: "hooks", path: hooksFile.path, exists: exists(hooksFile)),
            ProtocolV0.EngineFile(
                kind: "permissions",
                path: projectRoot.appendingPathComponent(".vibecoder/permissions.json").path,
                exists: exists(projectRoot.appendingPathComponent(".vibecoder/permissions.json"))),
            ProtocolV0.EngineFile(
                kind: "instructions",
                path: projectRoot.appendingPathComponent(".agentos/instructions.md").path,
                exists: exists(projectRoot.appendingPathComponent(".agentos/instructions.md"))),
            ProtocolV0.EngineFile(
                kind: "memory",
                path: projectRoot.appendingPathComponent("MEMORY.md").path,
                exists: exists(projectRoot.appendingPathComponent("MEMORY.md"))),
            ProtocolV0.EngineFile(
                kind: "decisions",
                path: projectRoot.appendingPathComponent("DECISIONS.md").path,
                exists: exists(projectRoot.appendingPathComponent("DECISIONS.md"))),
            ProtocolV0.EngineFile(
                kind: "project-skills",
                path: projectRoot.appendingPathComponent(".vibecoder/skills", isDirectory: true).path,
                exists: exists(projectRoot.appendingPathComponent(".vibecoder/skills", isDirectory: true))),
            ProtocolV0.EngineFile(
                kind: "user-skills",
                path: home.appendingPathComponent(".vibecoder/skills", isDirectory: true).path,
                exists: exists(home.appendingPathComponent(".vibecoder/skills", isDirectory: true))),
            ProtocolV0.EngineFile(
                kind: "project-mcp",
                path: projectRoot.appendingPathComponent(".mcp.json").path,
                exists: exists(projectRoot.appendingPathComponent(".mcp.json"))),
            ProtocolV0.EngineFile(
                kind: "user-mcp",
                path: home.appendingPathComponent(".vibecoder/mcp.json").path,
                exists: exists(home.appendingPathComponent(".vibecoder/mcp.json"))),
        ]
        for url in skillFiles.sorted(by: { $0.path < $1.path }) {
            files.append(ProtocolV0.EngineFile(kind: "skill", path: url.path, exists: true))
        }
        return files
    }
}

/// The hooks file, in the shape AgentCore's `HookDispatcher` parses: an enabled `hooks` map
/// and a `disabledHooks` map with the same shape. VibeCode2 writes and reads only its own
/// entries, marked by the handler name `vibecode2:<id>`.
enum EngineHooks {
    static func engineEvent(_ event: ProtocolV0.HookEventName) -> String {
        switch event {
        case .sessionStart: return "SessionStart"
        case .userPromptSubmit: return "UserPromptSubmit"
        case .preToolUse: return "PreToolUse"
        case .postToolUse: return "PostToolUse"
        case .stop: return "Stop"
        }
    }

    private static func wireEvent(_ raw: String) -> ProtocolV0.HookEventName? {
        switch raw {
        case "SessionStart": return .sessionStart
        case "UserPromptSubmit": return .userPromptSubmit
        case "PreToolUse": return .preToolUse
        case "PostToolUse": return .postToolUse
        case "Stop": return .stop
        default: return nil
        }
    }

    static func write(_ hooks: [ProtocolV0.HookSpec], to file: URL) throws {
        var enabled: [String: [[String: Any]]] = [:]
        var disabled: [String: [[String: Any]]] = [:]
        for hook in hooks {
            var handler: [String: Any] = [
                "type": "command",
                "command": hook.command,
                "name": "\(EngineHome.hookSource):\(hook.id)",
            ]
            handler["timeout"] = hook.timeoutSeconds ?? 5
            let group: [String: Any] = [
                "matcher": hook.matcher ?? "",
                "hooks": [handler],
            ]
            if hook.enabled {
                enabled[engineEvent(hook.event), default: []].append(group)
            } else {
                disabled[engineEvent(hook.event), default: []].append(group)
            }
        }
        var root: [String: Any] = [:]
        if !enabled.isEmpty { root["hooks"] = enabled }
        if !disabled.isEmpty { root["disabledHooks"] = disabled }

        let fm = FileManager.default
        if root.isEmpty {
            if fm.fileExists(atPath: file.path) { try fm.removeItem(at: file) }
            return
        }
        try fm.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        let data = try JSONSerialization.data(withJSONObject: root, options: [.prettyPrinted, .sortedKeys])
        try data.write(to: file, options: .atomic)
    }

    /// Read the desk's own hooks back (used when a session resumes in a different process).
    static func read(from file: URL) -> [ProtocolV0.HookSpec] {
        guard let data = try? Data(contentsOf: file),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [] }
        var out: [ProtocolV0.HookSpec] = []
        for (key, enabled) in [("hooks", true), ("disabledHooks", false)] {
            guard let byEvent = root[key] as? [String: Any] else { continue }
            for (rawEvent, value) in byEvent {
                guard let event = wireEvent(rawEvent), let groups = value as? [[String: Any]] else { continue }
                for group in groups {
                    guard let handlers = group["hooks"] as? [[String: Any]] else { continue }
                    for handler in handlers {
                        guard let name = handler["name"] as? String,
                              name.hasPrefix("\(EngineHome.hookSource):"),
                              let command = handler["command"] as? String else { continue }
                        let id = String(name.dropFirst(EngineHome.hookSource.count + 1))
                        let matcher = group["matcher"] as? String ?? ""
                        out.append(ProtocolV0.HookSpec(
                            id: id,
                            name: id,
                            event: event,
                            command: command,
                            matcher: matcher.isEmpty ? nil : matcher,
                            timeoutSeconds: handler["timeout"] as? Int,
                            enabled: enabled))
                    }
                }
            }
        }
        return out.sorted { $0.id < $1.id }
    }
}

/// Skills: the engine's only per-skill switch is the `disable-model-invocation` frontmatter
/// key, honoured because discovery re-runs at every turn. VibeCode2 writes that one key and
/// leaves the rest of the file alone.
enum EngineSkills {
    /// VibeCode2's own packed-MCP computer-use skill. Named `cua-driver` so it also
    /// pre-empts a legacy full-registry skill of the same name from the user's home;
    /// a project skill with the same name still wins. Derived from the cua-driver
    /// skill pack (MIT) and tuned for VibeCode2's packed `apps`/`computer` MCP tools.
    static let cuaDriverSkill = DiscoveredSkill(
        name: "cua-driver",
        description: "Drive a native GUI app through the cua_driver MCP tools (apps, computer) using fresh views, row/name actions, menus, and returned-frame coordinates.",
        body: """
# cua-driver (packed MCP)

Use this when the user asks you to operate or automate a real Mac app through cua_driver.

1. Select the app and bring it visibly to the front with `apps`
   (`{"select":PID,"focus":true}` or `{"launch":"Name","focus":true}`), then observe with
   `computer({})`. Do not leave the target app behind other windows; you should be able to see
   the window change as you act. If `focus:true` is refused, tell the user visible control is blocked.
2. Include `"view": N` on every action call. Batch up to 12 known actions in `actions`.
   Prefer `{"click":{"point":[x,y]}}` using coordinates from the returned screenshot when the
   target is visually clear — this drives the visible agent cursor like a human. Use
   `{"click":{"row":N}}` or `{"click":{"name":"Exact label"}}` when a point is ambiguous or the
   window is newly opened/focused. Text: click/type at the field point or `insert` after focusing it.
3. Keyboard: `key` only supports enter, tab, escape, space, backspace, delete, home, end,
   pageup, pagedown, up, down, left, right. For shortcuts like New Note use an exact menu path:
   `{"menu":["File","New Note"]}`. `shortcut` only supports find, select_all, save, undo.
4. Pixel points: use `[x,y]` from the screenshot returned by that same view. Never multiply by
   Retina/screen scale, add window offsets, or reuse coordinates from an older view. For a
   smaller image request `max_width`/`format`, and trust the returned frame.
5. Never click an element whose row says `enabled=false`. Pick an enabled button/name or menu.
6. On failure, change strategy instead of repeating:
   - `element_disabled` -> use `click: {name}` or `menu`; if background delivery is refused,
     retry only when foreground input is allowed.
   - `point outside the latest action frame` -> take a fresh `computer({})` and use its returned
     coordinates, or switch to row/name/menu.
   - unsupported key -> use `menu` with the exact app menu path.
7. Verify at checkpoints with a fresh read (set `image_only` when you only need the tree or
   `query` to filter rows). Keep context small; do not dump full AX trees repeatedly.
8. Never run `cua-driver` via `run_shell` (CLI calls hang in the sandbox). Use only the
   `cua_driver__*` MCP tools. If they are not in your tool list, Computer Use is disabled for
   this chat — tell the user to enable Settings → Computer.
9. Stay in the GUI for GUI-only tasks; do not try AppleScript in a sandboxed shell unless the
   user explicitly permits non-GUI automation. Stop when the requested postcondition is verified.
""",
        fileURL: nil,
        source: .bundled,
        metadataOnly: false)

    static func discover(projectRoot: URL) -> [DiscoveredSkill] {
        var found = SkillDiscovery.discover(
            projectRoot: projectRoot,
            worktreeRoot: nil,
            includeBundled: true,
            home: nil,
            metadataOnly: true)
        var seen = Set(found.map { $0.name.lowercased() })
        // Built-in cua-driver skill first so a user's legacy full-registry copy does not
        // shadow the packed-MCP instructions; project/engine-home skills still win above.
        if seen.insert(cuaDriverSkill.name).inserted {
            found.append(cuaDriverSkill)
        }
        // User-level skills from the real home (the sidecar's CFFIXED home points at the
        // per-store engine home, so Foundation's default home walk cannot see these).
        let fm = FileManager.default
        if let home = ProcessInfo.processInfo.environment["HOME"], !home.isEmpty {
            let homeURL = URL(fileURLWithPath: home, isDirectory: true)
            for segments in [[".vibecoder", "skills"], [".claude", "skills"], [".opencode", "skills"], [".agents", "skills"]] {
                let dir = segments.reduce(homeURL) { $0.appendingPathComponent($1, isDirectory: true) }
                guard let entries = try? fm.contentsOfDirectory(
                    at: dir,
                    includingPropertiesForKeys: [.isDirectoryKey],
                    options: [.skipsHiddenFiles]) else { continue }
                for entry in entries.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
                    let file = entry.appendingPathComponent("SKILL.md", isDirectory: false)
                    guard fm.fileExists(atPath: file.path),
                          let skill = SkillDiscovery.parseMetadata(file: file, source: .user) else { continue }
                    let key = skill.name.lowercased()
                    guard seen.insert(key).inserted else { continue }
                    found.append(skill)
                }
            }
        }
        // Plugin bundles may ship skills in `.vibecoder/plugins/<id>/skills/<name>/SKILL.md`.
        for plugin in EnginePlugins.pluginDirs(projectRoot) {
            let pluginCanonical = EnginePlugins.canonical(plugin)
            let skillsDir = plugin.appendingPathComponent("skills", isDirectory: true)
            guard EnginePlugins.isInside(EnginePlugins.canonical(skillsDir), pluginCanonical) else { continue }
            guard let skillDirs = try? fm.contentsOfDirectory(at: skillsDir, includingPropertiesForKeys: nil) else { continue }
            for dir in skillDirs.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
                let file = dir.appendingPathComponent("SKILL.md", isDirectory: false)
                guard EnginePlugins.isInside(EnginePlugins.canonical(file), pluginCanonical),
                      fm.fileExists(atPath: file.path),
                      let skill = SkillDiscovery.parseMetadata(file: file, source: .project) else { continue }
                let key = skill.name.lowercased()
                guard seen.insert(key).inserted else { continue }
                found.append(skill)
            }
        }
        return found.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    /// Skills VibeCode2 knows about that AgentCore's own prompt index will not discover
    /// (plugins, real-home user skills, built-in cua-driver). Injected into the prompt.
    static func extraIndex(projectRoot: URL, worktreeRoot: URL? = nil, includeCua: Bool = true, compact: Bool = false) -> String? {
        let visible = Set(SkillDiscovery.discover(
            projectRoot: projectRoot,
            worktreeRoot: worktreeRoot,
            includeBundled: true,
            home: nil,
            metadataOnly: true).map { $0.name.lowercased() })
        let extras = discover(projectRoot: projectRoot)
            .filter { $0.isModelInvocable && !visible.contains($0.name.lowercased()) }
            .filter { includeCua || $0.name.lowercased() != "cua-driver" }
        guard !extras.isEmpty else { return nil }
        if compact {
            // Small-context models must spend their budget on tool schemas and task
            // context, not a long skill catalogue. Names still load via load_skill.
            var lines = [
                "# Available VibeCode2 skills",
                "Call `load_skill` with an exact name before using it.",
                ""
            ]
            for skill in extras.prefix(40) { lines.append("- `\(skill.name)`") }
            return lines.joined(separator: "\n")
        }
        var lines = [
            "# Available VibeCode2 skills",
            "These skills are installed in VibeCode2. Call `load_skill` with the exact name to load full instructions before using them. Do not invent names that are not listed.",
            ""
        ]
        for skill in extras.prefix(40) {
            let description = skill.description
                .replacingOccurrences(of: "\n", with: " ")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let clipped = description.count > 160 ? String(description.prefix(159)) + "…" : description
            lines.append(clipped.isEmpty ? "- `\(skill.name)`" : "- `\(skill.name)`: \(clipped)")
        }
        return lines.joined(separator: "\n")
    }

    static func byName(_ name: String, projectRoot: URL?) -> DiscoveredSkill? {
        let needle = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !needle.isEmpty, let projectRoot else { return nil }
        return discover(projectRoot: projectRoot).first { $0.name.lowercased() == needle }
            .map { SkillDiscovery.ensureBody($0) }
    }

    static func modelInvocableNames(projectRoot: URL?) -> [String] {
        guard let projectRoot else { return [] }
        return discover(projectRoot: projectRoot).filter(\.isModelInvocable).map(\.name).sorted()
    }

    /// Expanded `load_skill` implementation used by DeskTools' guarded wrapper. Resolves
    /// project, plugin, engine-home, real-home and built-in cua-driver skills uniformly.
    static func loadTool(arguments: ToolArguments, context: ToolContext) async -> ToolResult {
        let name: String = {
            if let value = arguments.stringOptional("skill") { return value.trimmingCharacters(in: .whitespacesAndNewlines) }
            if let value = arguments.raw["skill"] as? Int { return String(value) }
            if let value = arguments.raw["skill"] as? Double { return String(Int(value)) }
            if let value = arguments.raw["skill"] as? NSNumber { return value.stringValue }
            return ""
        }()
        guard !name.isEmpty else {
            return ToolResult(content: "load_skill: skill name is required.", isError: true)
        }
        let args = arguments.stringOptional("args")
        guard let skill = byName(name, projectRoot: context.projectRoot) else {
            let available = modelInvocableNames(projectRoot: context.projectRoot)
            let list = available.isEmpty ? "(none discovered — add .vibecoder/skills/<name>/SKILL.md)" : available.joined(separator: ", ")
            return ToolResult(content: "load_skill: unknown skill '\(name)'. Available: \(list)", isError: true)
        }
        if skill.disableModelInvocation {
            return ToolResult(
                content: "load_skill: skill '\(skill.name)' has disable-model-invocation and is not available to the model.",
                isError: true)
        }
        await SkillToolGate.shared.record(
            allowedTools: skill.allowedTools,
            conversationID: context.conversationID,
            skillName: skill.name)
        return ToolResult(content: SkillDiscovery.formatSkillMessage(skill, args: args), isError: false)
    }

    /// Only project, plugin and VibeCode2 engine-home skill files are inside the sidecar's
    /// writable fence and safe for the Settings toggle to edit; external user-home skills are
    /// read-only discoveries.
    static func isManaged(_ fileURL: URL?, projectRoot: URL) -> Bool {
        guard let fileURL else { return false }
        func canonical(_ url: URL) -> String {
            var buffer = [CChar](repeating: 0, count: Int(PATH_MAX))
            if realpath(url.path, &buffer) != nil { return String(cString: buffer) }
            return url.standardizedFileURL.path
        }
        func inside(_ path: String, _ root: String) -> Bool {
            path == root || path.hasPrefix(root.hasSuffix("/") ? root : root + "/")
        }
        let path = canonical(fileURL)
        return inside(path, canonical(projectRoot)) || inside(path, canonical(EngineHome.directory))
    }

    static func set(modelInvocable: Bool, at file: URL) throws {
        let fm = FileManager.default
        guard file.lastPathComponent == "SKILL.md", fm.fileExists(atPath: file.path) else {
            throw EngineSettingError("not an editable SKILL.md: \(file.path)")
        }
        let attributes = try? fm.attributesOfItem(atPath: file.path)
        if let size = attributes?[.size] as? Int, size > 1_000_000 {
            throw EngineSettingError("SKILL.md is too large to edit")
        }
        let text = try String(contentsOf: file, encoding: .utf8)
        let updated = setFrontmatterKey("disable-model-invocation", to: String(!modelInvocable), in: text)
        if updated != text {
            try updated.write(to: file, atomically: true, encoding: .utf8)
        }
    }

    /// Set or clear one scalar key in a `---` frontmatter block. Adding a key when the file
    /// has no frontmatter only happens when the value is not the engine's default.
    static func setFrontmatterKey(_ key: String, to value: String, in text: String) -> String {
        let lines = text.components(separatedBy: "\n")
        guard lines.first?.trimmingCharacters(in: .whitespaces) == "---",
              let close = (1..<lines.count).first(where: { lines[$0].trimmingCharacters(in: .whitespaces) == "---" })
        else {
            if value == "false" { return text }
            return "---\n\(key): \(value)\n---\n" + text
        }
        var updated = lines
        let prefix = "\(key):"
        if let index = (1..<close).first(where: { lines[$0].trimmingCharacters(in: .whitespaces).hasPrefix(prefix) }) {
            if value == "false" {
                updated.remove(at: index)
            } else {
                updated[index] = "\(key): \(value)"
            }
        } else {
            if value == "false" { return text }
            updated.insert("\(key): \(value)", at: 1)
        }
        return updated.joined(separator: "\n")
    }
}
