import AgentCore
import AppKit
import Foundation
import VibeCode2Protocol
import WebKit

/// Why the browser driver refused or failed. Every message lands inside the tool error the model
/// sees (`<tool> failed closed: <reason>`), so each one says what did not happen.
enum BrowserError: Error, LocalizedError, Sendable, Equatable {
    case off
    case invalidURL(String)
    case hostNotAllowed(String)
    case denied(String)
    case notLoaded
    case superseded
    case timeout
    case missingElement(String)
    case rules(String)
    case javascript(String)

    var errorDescription: String? {
        switch self {
        case .off:
            return "browsing is not allowed for this project"
        case .invalidURL(let raw):
            return "not an http(s) URL: \(raw)"
        case .hostNotAllowed(let host):
            return "host \(host.isEmpty ? "(none)" : host) is not on this project's browsing allow-list; nothing was loaded"
        case .denied(let action):
            return "the user denied \(action) — nothing happened on the page"
        case .notLoaded:
            return "no page loaded — call browser_navigate first"
        case .superseded:
            return "superseded by a newer navigation"
        case .timeout:
            return "navigation timed out"
        case .missingElement(let selector):
            return "no element matching \(selector)"
        case .rules(let reason):
            return reason
        case .javascript(let reason):
            return reason
        }
    }
}

/// The project's browsing policy, read from the session on every call so a Settings change lands
/// on the very next tool call. Fail-closed by construction: `enabled == false` or an empty list
/// allows nothing, and only an exact hostname match counts (no wildcards, no subdomain match).
struct BrowserPolicy: Sendable, Equatable {
    let enabled: Bool
    let allowedHosts: [String]

    static let disabled = BrowserPolicy(enabled: false, allowedHosts: [])

    init(enabled: Bool, allowedHosts: [String]) {
        self.enabled = enabled
        var seen = Set<String>()
        var hosts: [String] = []
        for raw in allowedHosts {
            guard let host = EnginePreferences.normalizedHost(raw), seen.insert(host).inserted else { continue }
            hosts.append(host)
        }
        self.allowedHosts = hosts.sorted()
    }

    init(_ settings: ProtocolV0.BrowserSettings?) {
        self.init(enabled: settings?.enabled ?? false, allowedHosts: settings?.allowedHosts ?? [])
    }

    func allows(host: String?) -> Bool {
        guard enabled, let host = host?.lowercased(), !host.isEmpty else { return false }
        guard !BrowserPolicy.blocksLocalAddress(host: host) else { return false }
        return allowedHosts.contains(host)
    }

    /// The same loopback/private-address rule AgentCore's `browser_navigate` applies before the
    /// driver is called (`FetchURLTool.isBlocked`, not public). Applied again to every navigation
    /// the web view starts on its own, so a link to a numeric loopback host never becomes a load.
    static func blocksLocalAddress(host: String) -> Bool {
        var h = host.lowercased()
        if h.hasPrefix("[") && h.hasSuffix("]") { h = String(h.dropFirst().dropLast()) }
        while h.hasSuffix(".") { h.removeLast() }
        if h.isEmpty || h == "localhost" || h == "0" || h == "::1" { return true }
        if h.hasPrefix("::ffff:") { return blocksLocalAddress(host: String(h.dropFirst("::ffff:".count))) }
        if h.hasPrefix("0:0:0:0:0:ffff:") {
            return blocksLocalAddress(host: String(h.dropFirst("0:0:0:0:0:ffff:".count)))
        }
        if !h.contains("."), !h.contains(":"), let n = UInt32(h) {
            let dotted = "\((n >> 24) & 0xff).\((n >> 16) & 0xff).\((n >> 8) & 0xff).\(n & 0xff)"
            return blocksLocalAddress(host: dotted)
        }
        for prefix in ["127.", "10.", "192.168.", "169.254.", "0."] where h.hasPrefix(prefix) { return true }
        if h.hasPrefix("172.") {
            let parts = h.split(separator: ".")
            if parts.count >= 2, let second = Int(parts[1]), (16...31).contains(second) { return true }
        }
        return false
    }
}

/// The Phase 9 browser driver: the sidecar's enforcement point under AgentCore's four browser
/// tools (`BrowserUseRuntime.install`). It is `@MainActor` because WebKit is: `WKWebViewConfiguration`
/// aborts the process when built off the main thread (proven in the spike), so the web view and
/// its delegate live on the real main actor — `Entry.swift` keeps `RunLoop.main` pumped for them.
///
///   • Navigate and snapshot are reads: navigate must hit an allowed host; snapshot reads the
///     loaded page through JavaScript as data.
///   • Click and type are mutations: refused until the user answers an `approval.requested` row
///     on the desk through the same `InteractionDesk` a shell approval uses.
///   • Every navigation raises a `browser.visit` line — for the transcript info row, the desk's
///     per-project browse log, and a refusal is raised the same way.
@MainActor
final class SessionBrowserDriver: BrowserUseDriver, @unchecked Sendable {
    private let policyProvider: @Sendable () async -> BrowserPolicy
    private let visitSink: @Sendable (ProtocolV0.BrowserVisitEvent) async -> Void
    private let approvalSink: @Sendable (ProtocolV0.ApprovalRequestedEvent) async -> Void
    private let settledSink: @Sendable (ProtocolV0.ApprovalSettledEvent) async -> Void
    private let desk: InteractionDesk
    private let projectRoot: String
    private var box: WebBox?

    init(
        policy: @escaping @Sendable () async -> BrowserPolicy,
        visit: @escaping @Sendable (ProtocolV0.BrowserVisitEvent) async -> Void,
        approval: @escaping @Sendable (ProtocolV0.ApprovalRequestedEvent) async -> Void,
        settled: @escaping @Sendable (ProtocolV0.ApprovalSettledEvent) async -> Void,
        desk: InteractionDesk,
        projectRoot: String
    ) {
        self.policyProvider = policy
        self.visitSink = visit
        self.approvalSink = approval
        self.settledSink = settled
        self.desk = desk
        self.projectRoot = projectRoot
    }

    // MARK: - BrowserUseDriver

    func navigate(url raw: String) async throws -> BrowserPageState {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let parsed = URL(string: trimmed)
        let requestedHost = parsed?.host?.lowercased() ?? ""
        let policy = await policyProvider()
        guard policy.enabled else {
            await record(url: trimmed, host: requestedHost, title: "", ok: false, detail: BrowserError.off.errorDescription)
            throw BrowserError.off
        }
        guard let url = parsed,
              let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
              !requestedHost.isEmpty else {
            throw BrowserError.invalidURL(trimmed)
        }
        guard policy.allows(host: requestedHost) else {
            let error = BrowserError.hostNotAllowed(requestedHost)
            await record(url: trimmed, host: requestedHost, title: "", ok: false, detail: error.errorDescription)
            throw error
        }
        let web = ensureBox()
        do {
            let state = try await web.load(url, allowedHosts: policy.allowedHosts)
            let finalHost = URL(string: state.url)?.host?.lowercased() ?? requestedHost
            await record(url: state.url, host: finalHost, title: state.title, ok: true, detail: nil)
            return state
        } catch {
            let detail = (error as? BrowserError)?.errorDescription ?? error.localizedDescription
            await record(url: trimmed, host: requestedHost, title: box?.pageState().title ?? "", ok: false, detail: detail)
            throw error
        }
    }

    func snapshot() async throws -> BrowserSnapshot {
        let policy = await policyProvider()
        guard policy.enabled else { throw BrowserError.off }
        guard let web = box, web.hasPage else { throw BrowserError.notLoaded }
        guard policy.allows(host: web.currentHost) else {
            throw BrowserError.hostNotAllowed(web.currentHost)
        }
        return try await web.snapshot()
    }

    func click(selector: String) async throws {
        let web = try await mutationBox()
        let page = web.pageState()
        let generation = web.pageGeneration
        guard let signature = await web.elementSignature(selector: selector) else {
            throw BrowserError.missingElement(selector)
        }
        let decision = await approve(
            verb: BrowserClickTool.name,
            host: web.currentHost,
            reason: "Click inside the project's browser on \(web.currentHost)",
            detail: "Click \(selector) on “\(page.title.isEmpty ? page.url : page.title)” — \(page.url)")
        guard decision == .once || decision == .always else {
            throw BrowserError.denied("click on \(selector)")
        }
        try await revalidateMutation(
            web: web, selector: selector, page: page, generation: generation, signature: signature)
        try await web.click(selector: selector)
    }

    func typeText(selector: String, text: String) async throws {
        let web = try await mutationBox()
        let page = web.pageState()
        let generation = web.pageGeneration
        guard let signature = await web.elementSignature(selector: selector) else {
            throw BrowserError.missingElement(selector)
        }
        let preview = Self.dataPreview(text)
        let decision = await approve(
            verb: BrowserTypeTool.name,
            host: web.currentHost,
            reason: "Type into a field in the project's browser on \(web.currentHost)",
            detail: "Type “\(preview)” into \(selector) on “\(page.title.isEmpty ? page.url : page.title)” — \(page.url)")
        guard decision == .once || decision == .always else {
            throw BrowserError.denied("typing into \(selector)")
        }
        try await revalidateMutation(
            web: web, selector: selector, page: page, generation: generation, signature: signature)
        try await web.type(selector: selector, text: text)
    }

    /// Typed page data is shown in the approval row as a bounded, single-line preview.
    static func dataPreview(_ text: String, limit: Int = 120) -> String {
        let clean = text
            .replacingOccurrences(of: "\n", with: "↵")
            .replacingOccurrences(of: "\r", with: "")
            .replacingOccurrences(of: "\t", with: " ")
        if clean.count <= limit { return clean }
        return String(clean.prefix(limit)) + "…"
    }

    /// Re-check policy, loaded page, generation and target element immediately after the user
    /// approves and before the mutation runs: a page that navigated or replaced its form while
    /// the row was open cannot inherit the approval.
    private func revalidateMutation(
        web: WebBox,
        selector: String,
        page: BrowserPageState,
        generation: Int,
        signature: String
    ) async throws {
        let policy = await policyProvider()
        guard policy.enabled else { throw BrowserError.off }
        guard policy.allows(host: web.currentHost) else {
            throw BrowserError.hostNotAllowed(web.currentHost)
        }
        let current = web.pageState()
        guard current.url == page.url, web.pageGeneration == generation else {
            throw BrowserError.superseded
        }
        guard let currentSignature = await web.elementSignature(selector: selector) else {
            throw BrowserError.missingElement(selector)
        }
        guard currentSignature == signature else { throw BrowserError.superseded }
    }

    /// Close the off-screen web view. Called when browsing is switched off for the project
    /// and when the session closes.
    func shutdown() {
        box?.close()
        box = nil
    }

    // MARK: - policy and approvals

    private func loadedBox() throws -> WebBox {
        guard let web = box, web.hasPage else { throw BrowserError.notLoaded }
        return web
    }

    /// Current policy gate shared by the two mutation verbs: browsing on and the loaded page's
    /// host still on the allow-list. `loadedBox` already proved a page is loaded.
    private func mutationBox() async throws -> WebBox {
        let policy = await policyProvider()
        guard policy.enabled else { throw BrowserError.off }
        let web = try loadedBox()
        guard policy.allows(host: web.currentHost) else {
            throw BrowserError.hostNotAllowed(web.currentHost)
        }
        return web
    }

    /// Raise a fresh approval row for every browser mutation and wait for the user. Nothing is
    /// remembered across calls: `always` answers this one action only (the desk hides Always for
    /// browser rows too), so page text can never inherit a grant and trigger a later mutation.
    private func approve(verb: String, host: String, reason: String, detail: String) async -> ShellApprovalDecision {
        let id = UUID()
        // Claim the slot before announcing the row: an answer can arrive before this task's
        // continuation reaches the desk (see InteractionDesk.expectApproval).
        await desk.expectApproval(id)
        // The row is the same `approval.requested` a shell approval raises; permission was already
        // decided by the engine (the project allows browsing), so nothing else evaluates it.
        await approvalSink(ProtocolV0.ApprovalRequestedEvent(
            id: id.uuidString,
            toolName: verb,
            reason: reason,
            command: nil,
            detail: detail,
            projectRoot: projectRoot.isEmpty ? nil : projectRoot,
            worktreeRoot: nil,
            permissionRequestAlreadyEvaluated: true))
        let decision = await desk.waitForApproval(id)
        await settledSink(ProtocolV0.ApprovalSettledEvent(
            id: id.uuidString,
            decision: EventEmitter.approvalDecision(decision)))
        return decision
    }

    // MARK: - the web view

    private func ensureBox() -> WebBox {
        if let box { return box }
        let created = WebBox()
        created.onBlockedNavigation = { [weak self] url in
            guard let self else { return }
            Task { @MainActor in await self.reportBlockedNavigation(url) }
        }
        box = created
        return created
    }

    /// The web view cancelled a navigation the page started on its own (a link, script, redirect
    /// or subframe) because its host is off the allow-list. Recorded as a refused visit.
    private func reportBlockedNavigation(_ url: URL) async {
        let host = url.host?.lowercased() ?? ""
        await record(
            url: url.absoluteString,
            host: host,
            title: box?.pageState().title ?? "",
            ok: false,
            detail: "blocked by this project's browsing allow-list — \(host.isEmpty ? "no host" : host) is not on the list")
    }

    private func record(url: String, host: String, title: String, ok: Bool, detail: String?) async {
        await visitSink(ProtocolV0.BrowserVisitEvent(
            id: UUID().uuidString,
            url: url,
            host: host,
            title: title,
            ok: ok,
            detail: detail))
    }
}

/// Off-screen, non-persistent `WKWebView` box, ported from VibeCoder's
/// `App/Services/BrowserUseRegistration.swift` (`BrowserWebViewBox`) with two additions: the
/// allow-list is enforced here as well as in the driver (delegate decisions for every navigation,
/// plus a content rule list for every subresource the page loads), and popups are refused.
///
/// Threading: WebKit only works on the main thread, so this class is `@MainActor` and the
/// `evaluateJavaScript` continuation never blocks it (a semaphore there deadlocks).
@MainActor
final class WebBox: NSObject, WKNavigationDelegate, WKUIDelegate {
    private let webView: WKWebView
    private let window: NSWindow
    private var pending: CheckedContinuation<Void, Error>?
    private var inFlight: WKNavigation?
    private var loadGeneration = 0
    private var loaded = false
    private var allowedHosts: Set<String> = []
    private var rulesKey = ""
    private var hasRules = false

    /// Called for a navigation the web view cancelled that the driver did not start (so the
    /// driver's own refused load is reported once, by `load` throwing, not twice).
    var onBlockedNavigation: ((URL) -> Void)?

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.suppressesIncrementalRendering = true
        let prefs = WKWebpagePreferences()
        prefs.allowsContentJavaScript = true
        config.defaultWebpagePreferences = prefs
        let wv = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 800), configuration: config)
        self.webView = wv
        let win = NSWindow(
            contentRect: NSRect(x: -4000, y: -4000, width: 1280, height: 800),
            styleMask: [.borderless],
            backing: .buffered,
            defer: true
        )
        win.isReleasedWhenClosed = false
        win.isExcludedFromWindowsMenu = true
        win.collectionBehavior = [.transient, .ignoresCycle, .stationary]
        win.contentView = wv
        win.orderOut(nil)
        self.window = win
        super.init()
        wv.navigationDelegate = self
        wv.uiDelegate = self
    }

    var hasPage: Bool { loaded }

    var currentHost: String { webView.url?.host?.lowercased() ?? "" }

    /// Monotonic navigation counter: an approval is bound to the page generation it was shown on.
    var pageGeneration: Int { loadGeneration }

    /// Stable-enough fingerprint of the target element for TOCTOU binding across an approval wait.
    func elementSignature(selector: String) async -> String? {
        guard loaded else { return nil }
        let escaped = Self.jsString(selector)
        let js = """
        (() => {
          const el = document.querySelector(\(escaped));
          if (!el) return '';
          const text = (el.textContent || '').trim().slice(0, 120);
          const value = ('value' in el) ? String(el.value).slice(0, 200) : '';
          const label = el.getAttribute('aria-label') || '';
          return [el.tagName, el.id || '', el.getAttribute('name') || '', label, text, value].join('|');
        })()
        """
        let raw = (try? await evaluate(js)) ?? ""
        return raw.isEmpty ? nil : raw
    }

    func pageState() -> BrowserPageState {
        BrowserPageState(url: webView.url?.absoluteString ?? "", title: webView.title ?? "")
    }

    func load(_ url: URL, allowedHosts hosts: [String]) async throws -> BrowserPageState {
        try await installRules(for: hosts)
        loaded = false
        loadGeneration += 1
        let generation = loadGeneration
        if let old = pending {
            pending = nil
            inFlight = nil
            old.resume(throwing: BrowserError.superseded)
        }
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            pending = continuation
            inFlight = webView.load(URLRequest(url: url, timeoutInterval: 20))
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 20_000_000_000)
                guard generation == loadGeneration, let still = pending else { return }
                pending = nil
                inFlight = nil
                still.resume(throwing: BrowserError.timeout)
            }
        }
        // Let simple pages paint before snapshot/click.
        try await Task.sleep(nanoseconds: 250_000_000)
        loaded = true
        return pageState()
    }

    // MARK: - reads

    func snapshot() async throws -> BrowserSnapshot {
        guard loaded else { throw BrowserError.notLoaded }
        let js = """
        (() => {
          const title = document.title || '';
          const url = location.href || '';
          const text = (document.body && document.body.innerText)
            ? document.body.innerText.slice(0, 8000) : '';
          const nodes = Array.from(document.querySelectorAll(
            'a, button, input, textarea, select, [role="button"], [onclick]'
          )).slice(0, 60);
          const esc = (s) => {
            try { return CSS.escape(s); } catch (e) {
              return String(s).replace(/[^a-zA-Z0-9_-]/g, '');
            }
          };
          const clickable = nodes.map((el, i) => {
            const sel = el.id
              ? ('#' + esc(el.id))
              : (el.name ? (el.tagName.toLowerCase() + '[name="' + String(el.name).replace(/"/g, '') + '"]') : el.tagName.toLowerCase());
            const label = (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim().slice(0, 80);
            return (i + 1) + '. ' + sel + (label ? (' — ' + label) : '');
          }).join('\\n');
          return JSON.stringify({title, url, text, clickable});
        })()
        """
        let raw = try await evaluate(js)
        guard let data = raw.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            let state = pageState()
            return BrowserSnapshot(url: state.url, title: state.title, text: raw, clickable: "")
        }
        return BrowserSnapshot(
            url: obj["url"] as? String ?? pageState().url,
            title: obj["title"] as? String ?? pageState().title,
            text: obj["text"] as? String ?? "",
            clickable: obj["clickable"] as? String ?? ""
        )
    }

    // MARK: - mutations (the driver already asked the user)

    func click(selector: String) async throws {
        guard loaded else { throw BrowserError.notLoaded }
        let escaped = Self.jsString(selector)
        let js = """
        (() => {
          const el = document.querySelector(\(escaped));
          if (!el) return 'missing';
          el.scrollIntoView({block:'center', inline:'center'});
          el.click();
          return 'ok';
        })()
        """
        let raw = try await evaluate(js)
        if raw != "ok" {
            throw BrowserError.missingElement(selector)
        }
    }

    func type(selector: String, text: String) async throws {
        guard loaded else { throw BrowserError.notLoaded }
        let escapedSel = Self.jsString(selector)
        let escapedText = Self.jsString(text)
        let js = """
        (() => {
          const el = document.querySelector(\(escapedSel));
          if (!el) return 'missing';
          el.focus();
          if ('value' in el) {
            el.value = \(escapedText);
            el.dispatchEvent(new Event('input', {bubbles:true}));
            el.dispatchEvent(new Event('change', {bubbles:true}));
          } else {
            el.textContent = \(escapedText);
          }
          return 'ok';
        })()
        """
        let raw = try await evaluate(js)
        if raw != "ok" {
            throw BrowserError.missingElement(selector)
        }
    }

    // MARK: - enforcement

    /// The one host rule every navigation and subresource passes: http(s), an exact allow-list
    /// host, and never a loopback/private literal. `about:` (the empty page) is allowed.
    private func allows(_ url: URL?) -> Bool {
        guard let url else { return false }
        if url.scheme?.lowercased() == "about" { return true }
        guard let host = url.host?.lowercased(), !host.isEmpty else { return false }
        return allowedHosts.contains(host) && !BrowserPolicy.blocksLocalAddress(host: host)
    }

    /// Content rule list: block everything by default, then ignore-previous-rules for each
    /// allowed host (exact host, optional port, then `/`, `?`, `#` or end of URL). WebKit does not
    /// apply content blockers to the main document — the delegate covers that — so this is the
    /// subresource fence: a page on an allowed host cannot fetch, image, or script another host.
    static func contentRules(allowedHosts: [String]) -> String {
        var items: [String] = [#"{"trigger":{"url-filter":".*"},"action":{"type":"block"}}"#]
        for host in allowedHosts {
            // JSON string escaping needs two backslashes, so the regex matches a literal dot.
            let escaped = host.replacingOccurrences(of: ".", with: #"\\."#)
            items.append(#"{"trigger":{"url-filter":"^https?://"# + escaped + #"(:[0-9]+)?[/?#]"},"action":{"type":"ignore-previous-rules"}}"#)
            items.append(#"{"trigger":{"url-filter":"^https?://"# + escaped + #"(:[0-9]+)?$"},"action":{"type":"ignore-previous-rules"}}"#)
        }
        return "[" + items.joined(separator: ",") + "]"
    }

    private func installRules(for hosts: [String]) async throws {
        let key = hosts.joined(separator: ",")
        if key == rulesKey, hasRules { return }
        let rules = Self.contentRules(allowedHosts: hosts)
        let identifier = Self.ruleIdentifier(rules)
        let compiled: WKContentRuleList = try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<WKContentRuleList, Error>) in
            WKContentRuleListStore.default().compileContentRuleList(
                forIdentifier: identifier, encodedContentRuleList: rules
            ) { list, error in
                if let list {
                    continuation.resume(returning: list)
                } else {
                    continuation.resume(throwing: BrowserError.rules(
                        "could not build the browsing allow-list rules: \(error?.localizedDescription ?? "unknown error")"))
                }
            }
        }
        webView.configuration.userContentController.removeAllContentRuleLists()
        webView.configuration.userContentController.add(compiled)
        allowedHosts = Set(hosts)
        rulesKey = key
        hasRules = true
    }

    private static func ruleIdentifier(_ rules: String) -> String {
        var hash: UInt64 = 0xcbf29ce484222325
        for byte in rules.utf8 {
            hash ^= UInt64(byte)
            hash = hash &* 0x100000001b3
        }
        return "vibecode2-" + String(hash, radix: 16)
    }

    // MARK: - WKNavigationDelegate

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
    ) {
        if allows(navigationAction.request.url) {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        refuse(navigationAction.request.url)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void
    ) {
        if allows(navigationResponse.response.url) {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        refuse(navigationResponse.response.url)
    }

    /// A cancelled navigation: if it was the driver's own load (a redirect or meta refresh to a
    /// host off the list), fail that load with the refusal; otherwise the page started it, so
    /// report it as a blocked navigation.
    private func refuse(_ url: URL?) {
        if pending != nil {
            finishPending(throwing: BrowserError.hostNotAllowed(url?.host?.lowercased() ?? ""))
        } else if let url, url.absoluteString != "about:blank" {
            onBlockedNavigation?(url)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard navigation === inFlight, let continuation = pending else { return }
        pending = nil
        inFlight = nil
        continuation.resume()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        guard navigation === inFlight else { return }
        finishPending(throwing: error)
    }

    func webView(
        _ webView: WKWebView,
        didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        guard navigation === inFlight else { return }
        finishPending(throwing: error)
    }

    // MARK: - WKUIDelegate

    /// Popups (`window.open`, `target="_blank"`) are refused: a new window would not be governed.
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        nil
    }

    // MARK: - teardown and helpers

    func close() {
        finishPending(throwing: BrowserError.off)
        loaded = false
        webView.stopLoading()
        webView.navigationDelegate = nil
        webView.uiDelegate = nil
        webView.configuration.userContentController.removeAllContentRuleLists()
        window.orderOut(nil)
        window.contentView = nil
        allowedHosts = []
        rulesKey = ""
        hasRules = false
    }

    private func finishPending(throwing error: Error) {
        guard let continuation = pending else { return }
        pending = nil
        inFlight = nil
        continuation.resume(throwing: error)
    }

    private func evaluate(_ js: String) async throws -> String {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<String, Error>) in
            webView.evaluateJavaScript(js) { result, error in
                if let error {
                    continuation.resume(throwing: BrowserError.javascript(error.localizedDescription))
                } else if let text = result as? String {
                    continuation.resume(returning: text)
                } else if result == nil {
                    continuation.resume(returning: "")
                } else {
                    continuation.resume(returning: String(describing: result!))
                }
            }
        }
    }

    private static func jsString(_ value: String) -> String {
        let escaped = value
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "'", with: "\\'")
            .replacingOccurrences(of: "\n", with: "\\n")
            .replacingOccurrences(of: "\r", with: "\\r")
        return "'\(escaped)'"
    }
}
