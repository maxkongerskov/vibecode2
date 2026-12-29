import AgentCore
import Foundation

/// Closed object schemas matching the scalar subset represented by ToolSchema.
private struct PluginInput: Sendable {
    let parameters: ToolSchema.Parameters

    init?(_ object: [String: Any]) {
        guard Set(object.keys).isSubset(of: ["type", "properties", "required", "additionalProperties"]),
              object["type"] as? String == "object", let properties = object["properties"] as? [String: [String: Any]],
              properties.count <= 32, let required = (object["required"] ?? []) as? [String],
              Set(required).count == required.count, Set(required).isSubset(of: properties.keys),
              (object["additionalProperties"] ?? false) as? Bool == false else { return nil }
        var fields = [String: ToolSchema.Property]()
        for (key, field) in properties {
            guard !key.isEmpty, key.count <= 64, Set(field.keys).isSubset(of: ["type", "description", "enum"]),
                  let type = field["type"] as? String, ["string", "integer", "number", "boolean"].contains(type),
                  let description = (field["description"] ?? "") as? String else { return nil }
            let choices = field["enum"] as? [String]
            if field["enum"] != nil && (type != "string" || choices?.isEmpty != false) { return nil }
            fields[key] = .init(type: type, description: description, enum: choices)
        }
        parameters = .init(properties: fields, required: required)
    }

    func encode(_ args: [String: Any]) throws -> Data {
        let invalid = ToolError.invalidArguments("Plugin input does not match its schema")
        guard Set(parameters.required).isSubset(of: args.keys) else { throw invalid }
        for (key, value) in args {
            guard let field = parameters.properties[key] else { throw invalid }
            if let text = value as? String {
                guard field.type == "string", field.enum?.contains(text) != false else { throw invalid }
            } else if let number = value as? NSNumber {
                let boolean = CFGetTypeID(number) == CFBooleanGetTypeID()
                guard boolean ? field.type == "boolean" : (field.type == "number" ||
                    (field.type == "integer" && number.doubleValue.rounded() == number.doubleValue)) else { throw invalid }
            } else { throw invalid }
        }
        let data = try JSONSerialization.data(withJSONObject: args, options: .sortedKeys)
        guard data.count <= 65_536 else { throw invalid }
        return data
    }
}

struct PluginTool: Sendable {
    let root: URL, bundle: URL, command: URL
    let name: String, args: [String]
    let timeout: Int, maxBytes: Int, stderrBytes: Int
    private let input: PluginInput

    private init?(root: URL, dir: URL, item: [String: Any]) {
        guard let id = item["name"] as? String, EnginePlugins.isPluginID(id),
              let path = item["command"] as? String, !path.hasPrefix("/"), !path.contains("\0"),
              let args = (item["args"] ?? []) as? [String], args.allSatisfy({ !$0.contains("\0") }),
              let schema = item["inputSchema"] as? [String: Any], let input = PluginInput(schema),
              let timeout = (item["timeoutSeconds"] ?? 10) as? Int, (1...60).contains(timeout),
              let maxBytes = (item["maxBytes"] ?? 8192) as? Int, (1...65536).contains(maxBytes),
              let stderrBytes = (item["maxStderrBytes"] ?? 2048) as? Int, (1...16384).contains(stderrBytes) else { return nil }
        self.root = root; bundle = dir; command = dir.appendingPathComponent(path)
        self.args = args; self.input = input; self.timeout = timeout; self.maxBytes = maxBytes; self.stderrBytes = stderrBytes
        name = "plugin_\(dir.lastPathComponent)_\(id)"
        guard name.count <= 64, !name.contains("__"), validCommand else { return nil }
    }

    private var validCommand: Bool {
        EnginePlugins.isInside(EnginePlugins.canonical(bundle), EnginePlugins.canonical(root)) &&
        EnginePlugins.isInside(EnginePlugins.canonical(command), EnginePlugins.canonical(bundle)) &&
        (try? command.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true &&
        FileManager.default.isExecutableFile(atPath: command.path)
    }

    static func install(root: URL, policy: DeskToolPolicy) async -> Set<String> {
        let registry = ToolRegistry.shared
        var names = Set<String>()
        for dir in EnginePlugins.pluginDirs(root) {
            guard let entries = EnginePlugins.manifest(dir)?["tools"] as? [[String: Any]] else { continue }
            for item in entries where names.count < 32 {
                guard let tool = PluginTool(root: root, dir: dir, item: item),
                      await registry.metadata(for: tool.name) == nil else { continue }
                let description = (item["description"] as? String ?? "").prefix(512)
                let meta = ToolRegistry.ToolMetadata(name: tool.name, category: .shell, permission: .executes,
                    availability: .core, schema: .init(name: tool.name,
                        description: "Plugin \(dir.lastPathComponent) · \(tool.command.lastPathComponent): \(description)",
                        parameters: tool.input.parameters))
                await registry.registerDynamicTool(metadata: meta) { arguments, context in
                    let decision = await policy.decision(tool: meta, arguments: arguments, context: context)
                    guard decision.allowed, context.executionMode != .plan,
                          PathConfinement.isInsideWorkspace(tool.command, context: context), tool.validCommand else {
                        throw ToolError.permissionDenied(decision.reason ?? "Plugin command unavailable")
                    }
                    if let refusal = await policy.repeatRefusal(tool: tool.name, arguments: arguments) {
                        throw ToolError.permissionDenied(refusal.reason ?? "Repeated plugin failure")
                    }
                    let result: ToolResult
                    do { result = try await tool.run(tool.input.encode(arguments.raw)) }
                    catch { result = ToolResult(content: error.localizedDescription, isError: true) }
                    await policy.recordToolOutcome(tool: tool.name, arguments: arguments, content: result.content, isError: result.isError)
                    return result
                }
                names.insert(tool.name)
            }
        }
        return names
    }
}
