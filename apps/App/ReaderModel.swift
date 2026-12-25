import SwiftUI
import UniformTypeIdentifiers
import WebKit

@MainActor
final class ReaderModel: NSObject, ObservableObject {
    @Published var unreachable = false      // nothing to show at all: no Mac and no saved copy
    let web: WKWebView, narrator = Narrator()
    private let link: MacLink, handler: SchemeHandler
    private var leftAt: Date?, watch: Task<Void, Never>?

    override init() {
        let host = Bundle.main.object(forInfoDictionaryKey: "HelperHost") as? String ?? ""
        var base = URL(string: "https://" + host)!
        #if DEBUG
        if let test = ProcessInfo.processInfo.environment["READER_TEST_URL"].flatMap(URL.init(string:)) { base = test }
        else if NSClassFromString("XCTestCase") != nil { base = URL(string: "http://127.0.0.1:9")! }     // tests never reach the real library
        #endif
        let relay = Relay()
        link = MacLink(base: base) { ok in Task { @MainActor in relay.model?.reach(ok) } }
        handler = SchemeHandler(link: link)
        let c = WKWebViewConfiguration()
        c.setURLSchemeHandler(handler, forURLScheme: SchemeHandler.scheme)
        c.userContentController.add(narrator, name: "voice")
        #if os(iOS)
        c.allowsInlineMediaPlayback = true
        #endif
        web = WKWebView(frame: .zero, configuration: c)
        super.init()
        relay.model = self
        narrator.tell = { [weak self] in self?.run($0) }
        web.navigationDelegate = self; web.uiDelegate = self
        handler.homeFailed = { [weak self] in self?.unreachable = true }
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

    private final class Relay: @unchecked Sendable { weak var model: ReaderModel? }

    func load() { unreachable = false; web.load(URLRequest(url: SchemeHandler.home)) }

    private func reach(_ ok: Bool) {
        run("window.readerApp?.reach(\(ok))")
        watch?.cancel()
        if ok { if unreachable { load() } } else {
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
        Task { let ok = await link.reachable; run("window.readerApp?.reach(\(ok))") }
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
