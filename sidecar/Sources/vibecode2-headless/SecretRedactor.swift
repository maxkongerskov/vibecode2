import Foundation

/// High-confidence credential redaction for persisted logs (the CUA audit trail).
/// Mirrors `src/modules/protocol/redact.ts`: only well-known token shapes are replaced so
/// ordinary source, prose, and tool output stay intact. Not applied to live tool output.
enum SecretRedactor {
    private struct Rule {
        let regex: NSRegularExpression
        let replacement: String
    }

    private static let rules: [Rule] = {
        let specs: [(pattern: String, options: NSRegularExpression.Options, replacement: String)] = [
            // Authorization header / Bearer token; 16+ token chars avoids ordinary prose.
            (#"(\bBearer\s+)[A-Za-z0-9._~+/-]{16,}=*"#, [.caseInsensitive], "$1[REDACTED:bearer]"),
            // OpenAI / Anthropic style `sk-` keys (including sk-proj- / sk-ant- / sk-live-).
            (#"\bsk-(?:(?:proj|ant|live)-)?[A-Za-z0-9_-]{16,}\b"#, [], "[REDACTED:api-key]"),
            // GitHub classic and fine-grained personal access tokens.
            (#"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b"#, [], "[REDACTED:github-token]"),
            // Slack bot/user/app/refresh/session tokens and incoming webhook URLs.
            (#"\bxox[abeprs]-[A-Za-z0-9-]{10,}\b"#, [], "[REDACTED:slack-token]"),
            (#"https://hooks\.slack\.com/services/[A-Za-z0-9/_-]+"#, [], "[REDACTED:slack-webhook]"),
            // AWS access key IDs (long-term and temporary).
            (#"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"#, [], "[REDACTED:aws-access-key]"),
            // Google API keys.
            (#"\bAIza[0-9A-Za-z_-]{35}\b"#, [], "[REDACTED:google-api-key]")
        ]
        return specs.compactMap { spec in
            guard let regex = try? NSRegularExpression(pattern: spec.pattern, options: spec.options) else {
                return nil
            }
            return Rule(regex: regex, replacement: spec.replacement)
        }
    }()

    static func redact(_ text: String) -> String {
        guard !text.isEmpty else { return text }
        var output = text
        for rule in rules {
            let range = NSRange(output.startIndex..<output.endIndex, in: output)
            output = rule.regex.stringByReplacingMatches(
                in: output,
                options: [],
                range: range,
                withTemplate: rule.replacement)
        }
        return output
    }
}
