import AgentCore
import Foundation

/// All configured providers use OpenAICompatibleBackend for outbound messages.
/// Keep the richer ChatMessage array on disk, including the inactive prefix.
struct PortableHistory {
    let messages: [ChatMessage]
    let boundary: UUID?
    let pendingRestoration: Bool

    private enum Invalid: Error { case message, pairing }
    private typealias Row = [String: Any]

    init(_ raw: String?) throws {
        let text = raw ?? ""
        let data = Data((text.isEmpty ? "[]" : text).utf8)
        guard let rows = try JSONSerialization.jsonObject(with: data) as? [Row] else { throw Invalid.message }
        let normalized = try rows.map(Self.normalize)
        let decoded = try JSONDecoder().decode([ChatMessage].self, from: JSONSerialization.data(withJSONObject: normalized))
        let marker = decoded.lastIndex { $0.role == .system && $0.content.hasPrefix("[Compacted: ") }
        boundary = marker.map { decoded[$0].id }
        pendingRestoration = marker.flatMap { rows[$0]["pendingPostCompactRestoration"] as? Bool } ?? false
        var pending = Set<String>()
        for message in decoded.dropFirst(marker ?? 0) {
            if message.role == .tool {
                guard let id = message.toolCallID, pending.remove(id) != nil else { throw Invalid.pairing }
            } else {
                guard pending.isEmpty else { throw Invalid.pairing }
                for call in message.toolCalls {
                    guard message.role == .assistant, !call.id.isEmpty, pending.insert(call.id).inserted else { throw Invalid.pairing }
                }
            }
        }
        guard pending.isEmpty else { throw Invalid.pairing }
        messages = decoded
    }

    private static func normalize(_ row: Row) throws -> Row {
        guard let role = row["role"] as? String, ChatMessage.Role(rawValue: role) != nil else { throw Invalid.message }
        var result = row
        if let wire = row["tool_calls"], !(wire is NSNull) {
            guard let calls = wire as? [Row], row["toolCalls"] == nil else { throw Invalid.message }
            result["toolCalls"] = try calls.map { call -> [String: String] in
                guard let id = call["id"] as? String, let function = call["function"] as? Row,
                      let name = function["name"] as? String, let arguments = function["arguments"] as? String else { throw Invalid.message }
                return ["id": id, "name": name, "arguments": arguments]
            }
        }
        result["toolCallID"] = row["toolCallID"] ?? row["tool_call_id"]
        result["reasoningContent"] = row["reasoningContent"] ?? row["reasoning_content"]
        if let parts = row["content"] as? [Row] {
            result["content"] = try parts.map { part -> String in
                guard part["type"] as? String == "text", let text = part["text"] as? String else { throw Invalid.message }
                return text
            }.joined()
        }
        return result
    }

    static func encode(_ conversation: Conversation) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        var data = try encoder.encode(conversation.messages)
        if conversation.pendingPostCompactRestoration, let id = conversation.compactionBoundaryMessageId,
           let i = conversation.messages.firstIndex(where: { $0.id == id }),
           var rows = try JSONSerialization.jsonObject(with: data) as? [Row] {
            rows[i]["pendingPostCompactRestoration"] = true
            data = try JSONSerialization.data(withJSONObject: rows, options: .sortedKeys)
        }
        return String(decoding: data, as: UTF8.self)
    }
}
