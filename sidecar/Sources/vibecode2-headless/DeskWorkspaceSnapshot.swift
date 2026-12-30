import AgentCore
import Foundation

/// Bounded workspace snapshot around foreground shell / execute_code so `/undo`
/// can reverse shell-caused edits, deletions, and newly created files too.
enum DeskWorkspaceSnapshot {
    private static let skippedDirectories: Set<String> = [
        ".git", ".vibecoder", "node_modules", ".build", "build", "dist", "out",
        ".next", ".cache", "target", "DerivedData", ".swiftpm"
    ]
    private static let maxFiles = 500
    private static let maxFileBytes = 1_000_000

    static func root(for context: ToolContext) -> URL {
        context.worktreeRoot ?? context.projectRoot ?? context.workingDirectory
    }

    static func listFiles(root: URL) -> Set<String> {
        let fm = FileManager.default
        guard let enumerator = fm.enumerator(
            at: root,
            includingPropertiesForKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey],
            options: [.skipsHiddenFiles]
        ) else { return [] }
        var out = Set<String>()
        for case let url as URL in enumerator {
            if out.count >= maxFiles { break }
            let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
            if values?.isDirectory == true {
                if skippedDirectories.contains(url.lastPathComponent) {
                    enumerator.skipDescendants()
                }
                continue
            }
            if values?.isSymbolicLink == true { continue }
            guard values?.isRegularFile == true else { continue }
            if (values?.fileSize ?? 0) > maxFileBytes { continue }
            out.insert(url.standardizedFileURL.path)
        }
        return out
    }

    static func captureBefore(root: URL, context: ToolContext) async -> Set<String> {
        let files = listFiles(root: root)
        for path in files.sorted() {
            _ = await CheckpointStore.shared.snapshotPath(
                URL(fileURLWithPath: path),
                conversationID: context.conversationID)
        }
        return files
    }

    static func recordCreated(after: Set<String>, before: Set<String>, context: ToolContext) async {
        for path in after.subtracting(before).sorted() {
            await CheckpointStore.shared.recordCreatedPath(path, conversationID: context.conversationID)
        }
    }
}
