import AgentCore
import Foundation
import VibeCode2Protocol

/// VibeCode2's local-only endpoint rule, mirrored from `protocol/engine.ts`.
/// No cloud model hosts, and no public endpoints at all: only loopback, mDNS/LAN names and
/// private addresses — the machines a user can actually run a local model on.
enum LocalBackendPolicy {
    private static let cloudHosts: [String] = [
        "api.openai.com", "api.anthropic.com", "api.x.ai", "openrouter.ai",
        "generativelanguage.googleapis.com", "api.groq.com", "api.deepseek.com",
        "api.moonshot.ai", "api.moonshot.cn", "api.mistral.ai", "api.cohere.ai",
        "api.together.xyz", "api.fireworks.ai", "api.perplexity.ai", "api.nvidia.com",
        "openai.azure.com", "cognitiveservices.azure.com"
    ]

    static func isCloudModelHost(_ raw: String) -> Bool {
        let host = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return cloudHosts.contains { host == $0 || host.hasSuffix("." + $0) }
    }

    private static func isPrivateIPv4(_ host: String) -> Bool {
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return false }
        let octets = parts.compactMap { Int($0) }
        guard octets.count == 4, octets.allSatisfy({ (0...255).contains($0) }) else { return false }
        let a = octets[0], b = octets[1]
        if a == 127 || a == 10 || a == 0 { return true }
        if a == 169 && b == 254 { return true }
        if a == 192 && b == 168 { return true }
        if a == 172 && (16...31).contains(b) { return true }
        return false
    }

    static func isLocalBackendHost(_ raw: String) -> Bool {
        var host = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if host.hasPrefix("[") && host.hasSuffix("]") { host = String(host.dropFirst().dropLast()) }
        while host.hasSuffix(".") { host.removeLast() }
        guard !host.isEmpty, !isCloudModelHost(host) else { return false }
        if host == "localhost" || host == "::1" || host == "0.0.0.0" || host == "::" { return true }
        if host.hasSuffix(".local") || host == "local" { return true }
        if host.hasSuffix(".internal") || host.hasSuffix(".lan") { return true }
        if host.hasSuffix(".localhost") { return true }
        if isPrivateIPv4(host) { return true }
        if host.contains(":") {
            if host == "::1" || host == "::" { return true }
            // Link-local fe80::/10 and unique-local fc00::/7.
            if let first = host.split(separator: ":").first, let word = UInt16(first, radix: 16) {
                if word & 0xffc0 == 0xfe80 || word & 0xfe00 == 0xfc00 { return true }
            }
            if host.hasPrefix("::ffff:") { return isLocalBackendHost(String(host.dropFirst(7))) }
            return false
        }
        // A dotted public IPv4 is not a local server.
        if host.range(of: #"^\d+\.\d+\.\d+\.\d+$"#, options: .regularExpression) != nil { return false }
        return false
    }

    private static func cloudDefaultURL(_ kind: ProtocolV0.BackendKind) -> String? {
        switch kind {
        case .openrouter: return "https://openrouter.ai/api/v1"
        case .openai: return "https://api.openai.com/v1"
        case .anthropic: return "https://api.anthropic.com/v1"
        case .groq: return "https://api.groq.com/openai/v1"
        case .deepseek: return "https://api.deepseek.com/v1"
        case .xai: return "https://api.x.ai/v1"
        case .mistral: return "https://api.mistral.ai/v1"
        case .together: return "https://api.together.xyz/v1"
        case .fireworks: return "https://api.fireworks.ai/inference/v1"
        case .google: return "https://generativelanguage.googleapis.com/v1beta/openai"
        default: return nil
        }
    }

    private static func cloudAllowedHost(_ kind: ProtocolV0.BackendKind) -> String? {
        guard let raw = cloudDefaultURL(kind), let url = URL(string: raw) else { return nil }
        return url.host?.lowercased()
    }

    private static func hostMatches(_ host: String, _ allowed: String) -> Bool {
        let h = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
        return h == allowed || h.hasSuffix("." + allowed)
    }

    /// Preserve the configured local URL (scheme, host, port and path); append `/v1` only when absent.
    static func baseURL(_ raw: String?) -> URL? {
        guard let raw, !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let withScheme = trimmed.range(of: #"^[a-zA-Z][a-zA-Z0-9+.-]*://"#, options: .regularExpression) == nil
            ? "http://" + trimmed : trimmed
        guard var components = URLComponents(string: withScheme),
              let scheme = components.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = components.host, !host.isEmpty else { return nil }
        guard isLocalBackendHost(host) else { return nil }
        var path = components.percentEncodedPath
        while path.hasSuffix("/") { path.removeLast() }
        if !path.lowercased().hasSuffix("/v1") { path += "/v1" }
        components.percentEncodedPath = path
        return components.url
    }

    /// Cloud providers are OpenAI-compatible APIs on their own host; the provider kind fixes
    /// the allowed host so a stored key can never be redirected elsewhere.
    static func cloudBaseURL(_ raw: String?, kind: ProtocolV0.BackendKind) -> URL? {
        guard let defaultRaw = cloudDefaultURL(kind),
              let defaultURL = URL(string: defaultRaw),
              let allowedHost = cloudAllowedHost(kind) else { return nil }
        guard let raw, !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return defaultURL
        }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let withScheme = trimmed.range(of: #"^[a-zA-Z][a-zA-Z0-9+.-]*://"#, options: .regularExpression) == nil
            ? "https://" + trimmed : trimmed
        guard var components = URLComponents(string: withScheme),
              let scheme = components.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = components.host, !host.isEmpty,
              hostMatches(host, allowedHost) else { return nil }
        var path = components.percentEncodedPath
        while path.hasSuffix("/") { path.removeLast() }
        if path.isEmpty { path = defaultURL.path }
        while path.hasSuffix("/") { path.removeLast() }
        components.percentEncodedPath = path
        return components.url
    }

    static func problem(for config: ProtocolV0.BackendConfig) -> (code: ProtocolV0.ErrorCode, message: String)? {
        guard let raw = config.baseURL, !raw.isEmpty else {
            if config.kind == .custom {
                return (.bad_request, "custom backend requires baseURL (http://127.0.0.1:<port>/v1)")
            }
            return nil
        }
        guard let url = URLComponents(string: raw), let host = url.host, !host.isEmpty else {
            return (.bad_request, "backend baseURL must be an http(s) URL: \(raw)")
        }
        if let allowed = cloudAllowedHost(config.kind) {
            guard hostMatches(host, allowed), cloudBaseURL(raw, kind: config.kind) != nil else {
                return (.bad_request, "\(host) is not the \(config.kind.rawValue) provider endpoint")
            }
            return nil
        }
        if isCloudModelHost(host) {
            return (.unsupported_backend, "\(host) is a cloud model API; choose its provider or use a local server")
        }
        guard baseURL(raw) != nil else {
            return (.bad_request, "\(host) is not a loopback or LAN backend URL: \(raw)")
        }
        return nil
    }

    static func resolvedBaseURL(for config: ProtocolV0.BackendConfig) -> URL? {
        if cloudDefaultURL(config.kind) != nil {
            return cloudBaseURL(config.baseURL, kind: config.kind)
        }
        if let configured = baseURL(config.baseURL) { return configured }
        let port: Int
        switch config.kind {
        case .ollama: port = 11434
        case .unslothStudio: port = 8888
        case .lmStudio: port = 1234
        case .exo: port = 52415
        case .omlx: port = 8080
        case .custom, .openrouter, .openai, .anthropic, .groq, .deepseek, .xai, .mistral, .together, .fireworks, .google:
            return nil
        }
        return URL(string: "http://127.0.0.1:\(port)/v1")
    }
}

/// One OpenAI-compatible local backend at the exact configured base URL. AgentCore's named
/// backends reduce a custom URL to host+port (dropping `/v1` paths and `https`) and some
/// silently read a key file outside VibeCode2's store; this adapter does neither. It delegates
/// to AgentCore's generic OpenAI-compatible backend (which uses its own streaming client and
/// message/thinking/tool wire encoding) so the loop is unchanged.
final class LocalOpenAIBackend: InferenceBackend, @unchecked Sendable {
    nonisolated let identifier: BackendIdentifier
    private let inner: OpenAICompatibleBackend

    init(
        identifier: BackendIdentifier,
        baseURL: URL,
        apiKey: String?,
        compatibility: OpenAICompatibility = .default
    ) {
        self.identifier = identifier
        self.inner = OpenAICompatibleBackend(
            baseURL: baseURL,
            apiKey: apiKey,
            compatibility: compatibility)
    }

    func listModels() async throws -> [ModelDescriptor] {
        try await inner.listModels().map {
            ModelDescriptor(
                id: $0.id,
                displayName: $0.displayName,
                backend: identifier,
                supportsTools: $0.supportsTools,
                contextLength: $0.contextLength,
                parameterCountB: $0.parameterCountB,
                isLoaded: $0.isLoaded)
        }
    }

    nonisolated func stream(request: ChatRequest) -> AsyncThrowingStream<ChatChunk, Error> {
        inner.stream(request: request)
    }

    func cancel(streamID: UUID) async {
        await inner.cancel(streamID: streamID)
    }
}
