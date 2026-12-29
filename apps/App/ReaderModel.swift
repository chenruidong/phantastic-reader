import SwiftUI
import UniformTypeIdentifiers
import WebKit

@MainActor
final class ReaderModel: NSObject, ObservableObject {
    enum Screen {
        case reading, starting
        case unreachable        // nothing to show at all: no Mac and no saved copy
        case noAddress
        #if os(macOS)
        case trouble(HelperService.Trouble)
        #endif
    }
    @Published private(set) var screen = Screen.reading
    @Published var askingAddress = false
    let web: WKWebView, narrator = Narrator()
    private var link: MacLink
    private let handler: SchemeHandler, relay = Relay()
    private var leftAt: Date?, watch: Task<Void, Never>?, starting: Task<Void, Never>?
    private var fixed = false       // a test's address stands, whatever the settings say

    override init() {
        var base = Address.current, fixed = false
        #if DEBUG
        if let test = ProcessInfo.processInfo.environment["READER_TEST_URL"].flatMap(URL.init(string:)) { base = test; fixed = true }
        else if NSClassFromString("XCTestCase") != nil { base = Self.nowhere; fixed = true }     // tests never reach the real library
        #endif
        self.fixed = fixed
        link = Self.link(base, fixed ? nil : Address.copies(base), relay)
        handler = SchemeHandler(link: link)
        let c = WKWebViewConfiguration()
        c.setURLSchemeHandler(handler, forURLScheme: SchemeHandler.scheme)
        c.userContentController.add(narrator, name: "voice")
        c.userContentController.add(relay, name: "app")
        #if os(iOS)
        c.allowsInlineMediaPlayback = true
        #endif
        web = WKWebView(frame: .zero, configuration: c)
        super.init()
        relay.model = self
        narrator.tell = { [weak self] in self?.run($0) }
        web.navigationDelegate = self; web.uiDelegate = self
        handler.homeFailed = { [weak self] in self?.screen = .unreachable }
        #if DEBUG
        web.isInspectable = true
        #endif
        #if os(iOS)
        web.scrollView.contentInsetAdjustmentBehavior = .never      // the page keeps clear of the notch by itself
        web.isOpaque = false; web.backgroundColor = .systemBackground
        #else
        web.setValue(false, forKey: "drawsBackground")
        #endif
        load()
        #if DEBUG && os(macOS)
        // For checking the layout and the scrolling: runs each part of a script in turn, and prints what it returns and a picture of the page.
        let env = ProcessInfo.processInfo.environment
        if let script = env["READER_CHECK"] {
            Task {
                try? await Task.sleep(for: .seconds(1))
                if let s = env["READER_SIZE"]?.split(separator: "x").compactMap({ Double($0) }), s.count == 2 { web.window?.setContentSize(NSSize(width: s[0], height: s[1])) }
                try? await Task.sleep(for: .seconds(3))
                for part in script.components(separatedBy: "//----") {
                    do { let r = try await web.callAsyncJavaScript(part, contentWorld: .page); print("SAID:\(r ?? "")") } catch { print("SAID:\(error)") }
                    if let t = try? await web.takeSnapshot(configuration: nil).tiffRepresentation, let p = NSBitmapImageRep(data: t)?.representation(using: .png, properties: [:]) { print("PNG:\(p.base64EncodedString())") }
                }
                exit(0)
            }
        }
        #endif
    }

    private final class Relay: NSObject, WKScriptMessageHandler, @unchecked Sendable {
        weak var model: ReaderModel?
        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any], body["do"] as? String == "address" else { return }
            Task { @MainActor in self.model?.askingAddress = true }
        }
    }

    private static let nowhere = URL(string: "http://127.0.0.1:9")!
    private static func link(_ base: URL?, _ copies: URL?, _ relay: Relay) -> MacLink {
        MacLink(base: base, cache: DiskCache(root: copies), near: copies != nil && Address.isHere(base?.host())) { ok in Task { @MainActor in relay.model?.reach(ok) } }
    }

    /// Reads from another Mac, or from the usual one when there is no address. Copies of the other library are kept apart.
    func move(to url: URL?) {
        Address.save(url)
        guard !fixed else { return }
        link = Self.link(Address.current, Address.copies(Address.current), relay); handler.link = link
        load()
    }

    func load() {
        starting?.cancel(); starting = nil
        if !fixed {
            #if os(macOS)
            guard let base = Address.current else { screen = .noAddress; return }
            if HelperService.included, Address.isHere(base.host()) {
                screen = .starting
                starting = Task {
                    let t = await HelperService.start(base)
                    guard !Task.isCancelled else { return }
                    if let t { screen = .trouble(t) } else { show() }
                }
                return
            }
            #endif
        }
        show()
    }
    private func show() { screen = .reading; web.load(URLRequest(url: SchemeHandler.home)) }
    private var unreachable: Bool { if case .unreachable = screen { true } else { false } }

    private func reach(_ ok: Bool) {
        let hasAddr = fixed || Address.current != nil
        run("window.readerApp?.reach(\(ok), \(hasAddr))")
        watch?.cancel(); watch = nil
        if ok { if unreachable { load() } } else if hasAddr {
            watch = Task { [link] in while !Task.isCancelled { try? await Task.sleep(for: .seconds(15)); if !Task.isCancelled { await link.knock() } } }
        }
    }

    func run(_ js: String) { web.evaluateJavaScript(js, completionHandler: nil) }

    // MARK: coming and going between devices

    func left() {
        leftAt = Date()
        #if os(iOS)
        narrator.sleep()
        // Time for the page to save the place it is at, so another device can pick it up.
        var id = UIBackgroundTaskIdentifier.invalid
        let end: @MainActor @Sendable () -> Void = { if id != .invalid { UIApplication.shared.endBackgroundTask(id); id = .invalid } }
        id = UIApplication.shared.beginBackgroundTask(expirationHandler: end)
        Task { try? await Task.sleep(for: .seconds(5)); end() }
        #endif
    }

    func returned() {
        narrator.wake()
        guard let t = leftAt else { return }
        leftAt = nil
        if unreachable { load(); return }
        Task {
            if !(await link.reachable) {
                await link.knock()
                return
            }
            guard Date().timeIntervalSince(t) > 20, await link.movedElsewhere() else { return }
            run("window.readerApp?.refresh()")
        }
    }

    // MARK: files and links from outside

    func open(_ url: URL) {
        guard url.isFileURL else {
            if url.host() == "page" { run("location.hash = '#page'") }
            return
        }
        let ours = url.startAccessingSecurityScopedResource()
        defer { if ours { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { return }
        let type = UTType(filenameExtension: url.pathExtension), id = UUID().uuidString
        handler.inbox[id] = (data, type?.preferredMIMEType ?? "application/octet-stream")
        #if os(iOS)
        if url.path.contains("/Inbox/") { try? FileManager.default.removeItem(at: url) }     // iOS hands over a copy
        #endif
        let info: [String: Any] = ["id": id, "name": url.lastPathComponent, "picture": type?.conforms(to: .image) == true]
        guard let j = try? JSONSerialization.data(withJSONObject: info) else { return }
        waiting.append(String(decoding: j, as: UTF8.self)); deliver()
    }
    private var waiting: [String] = [], ready = false
    private func deliver() { guard ready else { return }; for j in waiting { run("window.readerApp?.receive(\(j))") }; waiting = [] }
}

extension ReaderModel: WKNavigationDelegate, WKUIDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if ["reader", "about", "blob"].contains(url.scheme) { return .allow }
        if ["http", "https"].contains(url.scheme), action.navigationType == .linkActivated {
            #if os(iOS)
            await UIApplication.shared.open(url)
            #else
            NSWorkspace.shared.open(url)
            #endif
        }
        return .cancel
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { ready = false }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        ready = true; deliver()
        let hasAddr = fixed || Address.current != nil
        Task {
            let ok = await link.reachable
            run("window.readerApp?.reach(\(ok), \(hasAddr))")
            if !ok && hasAddr && watch == nil { reach(false) }
        }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { load() }

    #if os(macOS)
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        let p = NSOpenPanel()
        p.allowsMultipleSelection = parameters.allowsMultipleSelection
        return await p.begin() == .OK ? p.urls : nil
    }
    #endif
}
