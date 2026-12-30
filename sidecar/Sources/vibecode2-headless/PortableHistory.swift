import AgentCore
import Foundation

/// Keep the richer ChatMessage array on disk, including the inactive prefix.
struct PortableHistory {
    let messages: [ChatMessage]
    let boundary: UUID?
    let pendingRestoration: Bool
    private let recordedVerification: VerificationState?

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
        if let ledger = rows.last?["verification"] as? Row {
            recordedVerification = try JSONDecoder().decode(VerificationState.self, from: JSONSerialization.data(withJSONObject: ledger))
        } else {
            recordedVerification = nil
        }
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

    /// Imported history may come from a different folder or predate external
    /// edits. Keep the outstanding work; require fresh positive tool evidence.
    func verification(in projectRoot: URL) -> VerificationState? {
        Self.restoreVerification(recordedVerification, in: projectRoot)
    }

    static func restoreVerification(_ state: VerificationState?, in projectRoot: URL) -> VerificationState? {
        guard let saved = state else { return nil }
        let prefix = projectRoot.standardizedFileURL.path + "/"
        let revisions = saved.revisions.filter { path, revision in
            revision > 0 && revision < Int.max && path.hasPrefix(prefix)
                && URL(fileURLWithPath: path).standardizedFileURL.path == path
        }
        let status = saved.completionStatus == .interrupted || saved.completionStatus == .blocked ? saved.completionStatus : nil
        guard !revisions.isEmpty || status != nil else { return nil }
        return VerificationState(revisions: revisions, pendingFiles: saved.pendingFiles.filter { revisions[$0] != nil },
                                 completionStatus: status)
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
        let ledger = conversation.verification
        let hasLedger = ledger?.hasEdits == true || ledger?.evidence.isEmpty == false ||
            ledger?.completionStatus == .blocked || ledger?.completionStatus == .interrupted
        if !conversation.messages.isEmpty, conversation.pendingPostCompactRestoration || hasLedger,
           var rows = try JSONSerialization.jsonObject(with: data) as? [Row] {
            if conversation.pendingPostCompactRestoration, let id = conversation.compactionBoundaryMessageId,
               let i = conversation.messages.firstIndex(where: { $0.id == id }) {
                rows[i]["pendingPostCompactRestoration"] = true
            }
            // Keep the array wire format. ChatMessage ignores these local fields
            // when decoded, so they never become model-visible message content.
            if hasLedger, let ledger {
                rows[rows.count - 1]["verification"] = try JSONSerialization.jsonObject(with: encoder.encode(ledger))
            }
            data = try JSONSerialization.data(withJSONObject: rows, options: .sortedKeys)
        }
        return String(decoding: data, as: UTF8.self)
    }
}

extension Conversation {
    /// Keep short, explicit user reminders even if the summarizer overlooks them.
    /// Stay within the active history, preserve the user role, and never promote
    /// file contents, assistant output or tools into a new system instruction.
    mutating func applyDeskCompaction(compacted: [ChatMessage], summaryText: String, dropped: Int) {
        let active = activeMessages
        let header = "# System reminder — earlier user notes (historical; newer requests take priority)\n"
        var notes: [String] = []
        for (index, message) in active.enumerated() where message.role == .user && message.images.isEmpty {
            let text = message.content.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.hasPrefix(header), index < dropped {
                notes = text.dropFirst(header.count).split(separator: "\n").suffix(3).map(String.init)
                    .filter { $0.utf8.count <= 384 }
                continue
            }
            guard !message.isWireOnlySystemReminder else { continue }
            if text.range(of: #"(?i)^(?:please\s+)?(?:forget|disregard|ignore (?:my |the )?(?:previous|earlier)|glem)\b"#,
                          options: .regularExpression) != nil { notes.removeAll() }
            guard index < dropped, text.utf8.count <= 384, !text.contains(where: \.isNewline),
                  text.range(of: #"(?i)^(?:please\s+)?(?:remember|keep in mind|husk)\b"#,
                             options: .regularExpression) != nil else { continue }
            notes.removeAll { $0 == text }
            notes.append(text)
            if notes.count > 3 { notes.removeFirst() }
        }
        let boundary = applyManualCompactionBoundary(compacted: compacted, summaryText: summaryText)
        if !notes.isEmpty, let index = messages.firstIndex(where: { $0.id == boundary.id }) {
            messages.insert(ChatMessage(role: .user, content: header + notes.joined(separator: "\n")), at: index + 1)
        }
        pendingPostCompactRestoration = true
    }
}
