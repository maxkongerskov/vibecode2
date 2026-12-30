import AppKit
import PDFKit

/// One document, supplied as bytes by the picker. No session, provider,
/// project, command interpolation or user-supplied path in this process.
enum AttachmentText {
    static func extract(format: String) -> Int32 {
        let limit = 12 * 1024 * 1024
        let input = FileHandle.standardInput.readData(ofLength: limit + 1)
        guard !input.isEmpty, input.count <= limit else { return 1 }
        var text = ""
        if format == "pdf" {
            guard let document = PDFDocument(data: input), !document.isLocked else { return 1 }
            for page in 0..<document.pageCount {
                if text.utf16.count > 48_000 { break }
                if let body = document.page(at: page)?.string { text += body + "\n" }
            }
        } else {
            let types: [String: NSAttributedString.DocumentType] = [
                "doc": .docFormat, "docx": .officeOpenXML, "odt": .openDocument, "rtf": .rtf
            ]
            guard let type = types[format],
                  let doc = try? NSAttributedString(data: input, options: [.documentType: type], documentAttributes: nil)
            else { return 1 }
            text = doc.string
        }
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return 1 }
        // One extra character lets the caller label the excerpt truthfully.
        FileHandle.standardOutput.write(Data(text.prefix(48_001).utf8))
        return 0
    }
}
