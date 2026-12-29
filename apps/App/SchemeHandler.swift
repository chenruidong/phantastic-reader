import WebKit

/// Serves reader://app/… to the web view: the reader from the Mac, plus the few files this app adds to it.
@MainActor
final class SchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "reader", home = URL(string: "reader://app/")!
    var link: MacLink
    var inbox: [String: (data: Data, type: String)] = [:]
    var homeFailed: () -> Void = {}
    private var running: [ObjectIdentifier: Task<Void, Never>] = [:]

    init(link: MacLink) { self.link = link }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let id = ObjectIdentifier(task), q = task.request
        guard let url = q.url else { return }
        running[id] = Task {
            let r = await reply(q, url)
            guard !Task.isCancelled, running.removeValue(forKey: id) != nil else { return }   // a stopped task must not be answered
            var h = r.headers
            h["Content-Length"] = String(r.data.count); h["Cache-Control"] = "no-store"
            task.didReceive(HTTPURLResponse(url: url, statusCode: r.status, httpVersion: "HTTP/1.1", headerFields: h)!)
            task.didReceive(r.data)
            task.didFinish()
        }
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        running.removeValue(forKey: ObjectIdentifier(task))?.cancel()
    }

    private func reply(_ q: URLRequest, _ url: URL) async -> MacLink.Reply {
        let path = url.path
        if path.hasPrefix("/app-inbox/") {
            guard let f = inbox.removeValue(forKey: url.lastPathComponent) else { return .text(404, "Not found") }
            return .init(status: 200, headers: ["Content-Type": f.type], data: f.data)
        }
        if ["/app-extra.css", "/app-extra.js", "/app-voice.js"].contains(path) {
            let ext = url.pathExtension
            guard let f = Bundle.main.url(forResource: url.deletingPathExtension().lastPathComponent, withExtension: ext), let d = try? Data(contentsOf: f) else { return .text(404, "Not found") }
            return .init(status: 200, headers: ["Content-Type": ext == "css" ? "text/css" : "text/javascript; charset=utf-8"], data: d)
        }
        var r = await link.answer(method: q.httpMethod ?? "GET", url: url, body: q.httpBody ?? q.httpBodyStream.map(Self.read), type: q.value(forHTTPHeaderField: "Content-Type"))
        if path == "/" || path == "/index.html" {
            guard r.status == 200 else { homeFailed(); return r }
            let ok = await link.reachable, configured = await link.hasAddress
            let html = String(decoding: r.data, as: UTF8.self)
                .replacingOccurrences(of: "<html", with: "<html data-mac-reach=\"\(ok ? "1" : "0")\" data-mac-configured=\"\(configured ? "1" : "0")\"")
                .replacingOccurrences(of: "</head>", with: "<link rel=\"stylesheet\" href=\"app-extra.css\"></head>")
                .replacingOccurrences(of: "</body>", with: "<script src=\"app-extra.js\"></script><script src=\"app-voice.js\"></script></body>")
            r.data = Data(html.utf8)
        }
        return r
    }

    private static func read(_ s: InputStream) -> Data {
        s.open(); defer { s.close() }
        var out = Data(), buf = [UInt8](repeating: 0, count: 65536)
        while case let n = s.read(&buf, maxLength: buf.count), n > 0 { out.append(contentsOf: buf[0..<n]) }
        return out
    }
}
