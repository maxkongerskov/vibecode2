import AgentCore
import Foundation
import VibeCode2Protocol

/// Detailed model-family capability profile used to tune the harness prompt, context plan,
/// and tool schema policy. Explicit runtime metadata (native Ollama / LM Studio discovery)
/// wins; otherwise the model id and size hints decide deterministically. Safety rules in
/// `HarnessPrompt` are never loosened by a profile.
struct ModelCapabilityProfile: Sendable, Equatable {
    enum Scale: String, Sendable {
        case compact
        case balanced
        case frontier
    }

    enum Family: String, Sendable {
        case qwen
        case glm
        case deepseek
        case llama
        case gemma
        case mistral
        case phi
        case minimax
        case gptOss = "gpt-oss"
        case claude
        case gpt
        case grok
        case kimi
        case command
        case unknown
    }

    enum ToolSchemaPolicy: String, Sendable {
        case full
        /// Compact/tiny-window local models get the core coding tools only;
        /// discovery via `tool_search` remains available.
        case core
        /// The model explicitly reports no tool calling; send no tool schemas.
        case none
    }

    let family: Family
    let scale: Scale
    let contextWindow: Int
    let outputReserve: Int
    let compactionTriggerPercent: Int
    let toolResultBytes: Int
    let maxSteps: Int
    let maxCalls: Int
    let keepHead: Bool
    let supportsTools: Bool
    let supportsVision: Bool
    let supportsThinking: Bool
    let thinking: ThinkingCapability?
    let toolSchemaPolicy: ToolSchemaPolicy
    let guidance: [String]

    var promptProfile: HarnessPrompt.ModelProfile {
        switch scale {
        case .compact: return .compactLocal
        case .balanced: return .balancedLocal
        case .frontier: return .frontier
        }
    }

    static func detect(
        _ spec: ProtocolV0.ModelSpec,
        hardware: HardwareBudget = .detect()
    ) -> ModelCapabilityProfile {
        let id = normalizeModelId(spec.id)
        let catalog = BundledModelCatalog.lookup(spec.id)
        let family = detectFamily(id: id, advertised: spec.family ?? catalog?.family)
        let scale = detectScale(
            id: id,
            parameterCountB: spec.parameterCountB ?? catalog?.parameterCountB,
            contextLength: spec.contextLength ?? catalog?.contextLength)

        // Precedence: runtime/user model.spec > bundled catalog > hardware fallback.
        let advertisedWindow = (spec.contextLength ?? catalog?.contextLength)
            .flatMap { $0 > 0 ? $0 : nil }
        let fallbackWindow = hardware.recommendedWindow(
            compact: scale == .compact,
            frontier: scale == .frontier)
        let window = min(16_777_216, max(1, advertisedWindow ?? fallbackWindow))
        let baseOutput: Int
        let triggerPercent: Int
        let baseToolBytes: Int
        let steps: Int
        let calls: Int
        switch scale {
        case .compact:
            baseOutput = 2048
            triggerPercent = 70
            baseToolBytes = 8192
            steps = 16
            calls = 24
        case .balanced:
            baseOutput = 4096
            triggerPercent = 75
            baseToolBytes = 16384
            steps = 24
            calls = 40
        case .frontier:
            baseOutput = 8192
            triggerPercent = 80
            baseToolBytes = 32768
            steps = 30
            calls = 64
        }

        let supportsTools = spec.supportsTools ?? catalog?.supportsTools ?? true
        let supportsVision = spec.supportsVision ?? catalog?.supportsVision ?? inferVision(id: id)
        let thinking = resolveThinking(spec: spec, family: family, catalog: catalog)
        let supportsThinking = spec.supportsThinking ?? catalog?.supportsThinking ?? (thinking != nil)
        let policy: ToolSchemaPolicy = {
            guard supportsTools else { return .none }
            if scale == .compact && window <= 16_384 { return .core }
            return .full
        }()
        let quantization = spec.quantization?
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let quantLabel = (quantization?.isEmpty == false) ? quantization : nil
        let guidance = guidanceLines(
            family: family,
            scale: scale,
            supportsTools: supportsTools,
            supportsVision: supportsVision,
            supportsThinking: supportsThinking || thinking != nil,
            quantization: quantLabel)

        return ModelCapabilityProfile(
            family: family,
            scale: scale,
            contextWindow: window,
            outputReserve: min(baseOutput, catalog?.maxOutputTokens ?? baseOutput, max(1, window / 8)),
            compactionTriggerPercent: triggerPercent,
            toolResultBytes: min(baseToolBytes, window / 2),
            maxSteps: steps,
            maxCalls: calls,
            keepHead: scale == .frontier,
            supportsTools: supportsTools,
            supportsVision: supportsVision,
            supportsThinking: supportsThinking,
            thinking: thinking,
            toolSchemaPolicy: policy,
            guidance: guidance)
    }

    // MARK: - Detection

    private static func normalizeModelId(_ raw: String) -> String {
        var id = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let slash = id.lastIndex(of: "/") {
            id = String(id[id.index(after: slash)...])
        }
        for ext in [".gguf", ".safetensors", ".bin", ".mlx"] where id.hasSuffix(ext) {
            id.removeLast(ext.count)
        }
        return id
    }

    private static func detectFamily(id: String, advertised: String?) -> Family {
        let text = "\((advertised ?? "").lowercased()) \(id)"
        func matches(_ needles: [String]) -> Bool {
            needles.contains { text.contains($0) }
        }
        if matches(["gpt-oss", "gpt_oss"]) { return .gptOss }
        if matches(["qwen", "qwq"]) { return .qwen }
        if matches(["glm", "chatglm"]) { return .glm }
        if matches(["deepseek"]) { return .deepseek }
        if matches(["llama", "codellama"]) { return .llama }
        if matches(["gemma"]) { return .gemma }
        if matches(["mistral", "mixtral", "magistral", "devstral"]) { return .mistral }
        if text.range(of: #"(?<![a-z])phi[-_0-9]"#, options: .regularExpression) != nil { return .phi }
        if matches(["minimax", "mini-max"]) { return .minimax }
        if matches(["claude", "sonnet", "opus", "haiku"]) { return .claude }
        if matches(["gpt-", "gpt5", "codex"]) ||
            text.range(of: #"(^|[/_ -])o[134]([-_.]|$)"#, options: .regularExpression) != nil {
            return .gpt
        }
        if matches(["grok"]) { return .grok }
        if matches(["kimi", "moonshot"]) { return .kimi }
        if matches(["command-r", "command-a"]) { return .command }
        return .unknown
    }

    private static func detectScale(
        id: String,
        parameterCountB: Double?,
        contextLength: Int?
    ) -> Scale {
        let parameters: Double? = {
            if let p = parameterCountB, p > 0 { return p }
            return HarnessPrompt.parameterCountFromIdentifier(id)
        }()
        if let parameters, parameters > 0 {
            if parameters <= 15 { return .compact }
            if parameters < 32 { return .balanced }
            return .frontier
        }
        if let contextLength, contextLength > 0 {
            if contextLength <= 16_384 { return .compact }
            if contextLength >= 100_000 { return .frontier }
            return .balanced
        }
        let frontierFamilies = [
            "gpt-", "o1", "o3", "o4", "claude", "sonnet", "opus", "gemini",
            "grok-", "deepseek", "mistral-large", "command-r-plus", "qwq-32b"
        ]
        if frontierFamilies.contains(where: { id.contains($0) }) { return .frontier }
        return .compact
    }

    private static func inferVision(id: String) -> Bool {
        let needles = ["-vl", "_vl", "vision", "llava", "pixtral", "gemma3", "gemma4"]
        return needles.contains { id.contains($0) }
    }

    private static func resolveThinking(
        spec: ProtocolV0.ModelSpec,
        family: Family,
        catalog: BundledModelCatalog.Entry?
    ) -> ThinkingCapability? {
        if spec.supportsThinking == false { return nil }
        let style: ThinkingAPIStyle
        let label: String
        switch family {
        case .glm:
            style = .glmThinking
            label = "Thinking"
        case .claude:
            style = .anthropicBudget
            label = "Thinking"
        case .grok, .gpt, .gptOss:
            style = .openaiReasoningEffort
            label = "Reasoning"
        default:
            style = .openaiReasoningEffort
            label = "Thinking"
        }
        // Catalog reasoning profiles are the shared source of truth for both UI and
        // engine encoding, so the effort the composer shows is never clamped away.
        if let reasoning = catalog?.reasoning {
            let levels = reasoning.levels.compactMap { ThinkingEffort(rawValue: $0) }
            if !levels.isEmpty {
                let requested = ThinkingEffort(rawValue: reasoning.defaultLevel)
                let defaultLevel = requested.flatMap { levels.contains($0) ? $0 : nil }
                    ?? (levels.contains(.medium) ? .medium
                        : levels.contains(.high) ? .high
                        : (levels.first(where: { $0 != .off }) ?? levels[0]))
                return ThinkingCapability(
                    style: style,
                    levels: levels,
                    defaultLevel: defaultLevel,
                    label: label)
            }
        }
        if let detected = ThinkingModelScanner.detect(modelId: spec.id) { return detected }
        guard spec.supportsThinking == true else { return nil }
        switch family {
        case .glm:
            return ThinkingCapability(
                style: .glmThinking,
                levels: [.off, .high, .max],
                defaultLevel: .high,
                label: "Thinking")
        case .grok:
            return ThinkingCapability(
                style: .openaiReasoningEffort,
                levels: [.low, .medium, .high, .max],
                defaultLevel: .high,
                label: "Reasoning")
        case .claude:
            return ThinkingCapability(
                style: .anthropicBudget,
                levels: [.off, .low, .medium, .high, .max],
                defaultLevel: .medium,
                label: "Thinking")
        default:
            // Runtime-advertised reasoning may carry richer levels (e.g. Studio's xhigh
            // mapped to max); accept the full shared ladder rather than clamping it away.
            return ThinkingCapability(
                style: .openaiReasoningEffort,
                levels: [.off, .low, .medium, .high, .max],
                defaultLevel: .medium,
                label: label)
        }
    }

    /// Low-bit quantization (Q2/Q3/IQ2/IQ3/2-3 bit) tends to garble literal arguments
    /// and long tool payloads; ask for shorter, verified steps.
    static func isLowBitQuantization(_ label: String?) -> Bool {
        guard let label, !label.isEmpty else { return false }
        let text = label.lowercased()
        return text.range(
            of: #"(^|[^a-z0-9])(iq?[23]|q[23])([_\-]|$)|(^|[^a-z0-9])[23][- ]?bit"#,
            options: .regularExpression) != nil
    }

    private static func guidanceLines(
        family: Family,
        scale: Scale,
        supportsTools: Bool,
        supportsVision: Bool,
        supportsThinking: Bool,
        quantization: String?
    ) -> [String] {
        func flag(_ value: Bool) -> String { value ? "on" : "off" }
        var capabilityLine = "- Capability profile: family=\(family.rawValue) · scale=\(scale.rawValue) · tools=\(flag(supportsTools)) · vision=\(flag(supportsVision)) · thinking=\(flag(supportsThinking))"
        if let quantization {
            capabilityLine += " · quant=\(quantization)"
        }
        var lines = [capabilityLine]
        switch family {
        case .qwen:
            lines.append("- Family guidance: Qwen — keep tool calls compact and literal; for multi-step work outline briefly, edit, then verify with a targeted read or test.")
        case .glm:
            lines.append("- Family guidance: GLM — decide the approach privately, then make literal tool calls; verify edits before summarizing.")
        case .deepseek:
            lines.append("- Family guidance: DeepSeek — keep reasoning out of tool arguments, make concrete tool calls, and verify changes before finishing.")
        case .llama:
            lines.append("- Family guidance: Llama — keep each step concrete and small; prefer one focused tool call at a time when uncertain.")
        case .gemma:
            lines.append("- Family guidance: Gemma — use short, explicit instructions and small tool calls; verify each edit with a targeted read or test.")
        case .mistral:
            lines.append("- Family guidance: Mistral — keep tool calls literal and bounded; verify after edits and avoid repeating failed calls.")
        case .phi:
            lines.append("- Family guidance: Phi — take one focused step at a time, keep tool arguments short, and verify immediately.")
        case .minimax:
            lines.append("- Family guidance: MiniMax — keep plans brief and tool calls literal; verify edits before finishing.")
        case .gptOss:
            lines.append("- Family guidance: GPT-OSS — use concise tool calls and inspect tool errors before changing strategy.")
        case .claude:
            lines.append("- Family guidance: Claude — batch independent reads/searches, carry multi-file edits through, and summarize verification evidence.")
        case .gpt:
            lines.append("- Family guidance: GPT — batch independent reads/searches, carry multi-file edits through, and summarize verification evidence.")
        case .grok:
            lines.append("- Family guidance: Grok — keep tool calls literal and verify edits before summarizing.")
        case .kimi:
            lines.append("- Family guidance: Kimi — keep tool calls compact and literal; verify edits before summarizing.")
        case .command:
            lines.append("- Family guidance: Command — keep steps explicit and verify edits before summarizing.")
        case .unknown:
            break
        }
        if !supportsTools {
            lines.append("- This model does not advertise tool calling. No tool schemas are offered; do not fabricate tool calls or claim tool results. Explain what you can do from the available context.")
        }
        if supportsVision {
            lines.append("- Vision input is available when the user attaches images.")
        }
        if supportsThinking {
            lines.append("- Reasoning support is advertised for this model; use the configured thinking effort when a task needs planning.")
        }
        if isLowBitQuantization(quantization) {
            lines.append("- Quantized local model: keep tool arguments literal and concise; re-read changed files and verify before finishing.")
        }
        return lines
    }
}
