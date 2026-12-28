import Foundation
import VibeCode2Protocol

/// Serialised stdout writer. Every protocol line is one atomic write; diagnostics go to
/// stderr only, so stdout is pure NDJSON.
final class Outbox: @unchecked Sendable {
    private let lock = NSLock()
    private let output = FileHandle.standardOutput

    func send<T: Encodable>(_ message: T) {
        do {
            let line = try ProtocolV0.encodeLine(message)
            write(line)
        } catch {
            Self.log("could not encode \(T.self): \(error)")
        }
    }

    func write(_ line: String) {
        lock.lock()
        defer { lock.unlock() }
        output.write(Data(line.utf8))
    }

    static func log(_ message: String) {
        let line = "vibecode2-headless: \(message)\n"
        FileHandle.standardError.write(Data(line.utf8))
    }
}
