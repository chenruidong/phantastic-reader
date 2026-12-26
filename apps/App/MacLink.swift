import Foundation

/// Carries the reader's requests to the helper on the Mac, and answers from saved copies when the Mac is out of reach.
///
/// Only the reading position can be changed while away. It is sent when the Mac is back, unless the book was
/// opened later on another device. Everything else that needs the Mac fails plainly, and the page says so.
actor MacLink {
    struct Reply: Sendable {
        var status: Int
        var headers: [String: String]
        var data: Data
        static func text(_ status: Int, _ s: String) -> Reply { Reply(status: status, headers: ["Content-Type": "text/plain; charset=utf-8"], data: Data(s.utf8)) }
        static func json(_ data: Data) -> Reply { Reply(status: 200, headers: ["Content-Type": "application/json"], data: data) }
    }
    struct Position: Codable { var pos: Int; var opened: Double; var pending: Bool }
    struct Unreachable: Error {}

    private let base: URL
    private let cache: DiskCache
    private let near: Bool                             // the library is on this very computer, so its pictures are not kept twice
    private let session: URLSession
    private let changed: @Sendable (Bool) -> Void      // told when the Mac goes out of reach or comes back
    private var positions: [String: Position]
    private var known: Set<String> = []                // books in the last list the page was given
    private var downUntil = Date.distantPast
    private(set) var reachable = true
    private var saving = false, savedAt = Date.distantPast
    private var sending: Task<Void, Never>?

    init(base: URL, cache: DiskCache = DiskCache(), near: Bool = false, changed: @escaping @Sendable (Bool) -> Void = { _ in }) {
        self.base = base; self.cache = cache; self.near = near; self.changed = changed
        let c = URLSessionConfiguration.ephemeral
        c.urlCache = nil; c.httpCookieStorage = nil; c.waitsForConnectivity = false; c.httpMaximumConnectionsPerHost = 8
        session = URLSession(configuration: c)
        positions = cache.get("positions").flatMap { try? JSONDecoder().decode([String: Position].self, from: $0.1) } ?? [:]
    }

    // MARK: answering the page

    func answer(method: String, url: URL, body: Data?, type: String?) async -> Reply {
        let path = url.path, items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if path.hasPrefix("/pics/") { return await picture(String(path.dropFirst(6)), method: method) }
        if path == "/api/db" {
            let doc = items.first { $0.name == "path" }?.value ?? "", list = items.contains { $0.name == "list" }
            switch method {
            case "GET": return await document(doc, list: list)
            case "PUT" where Self.isBook(doc): return await putBook(doc, body ?? Data())
            case "PUT", "DELETE":
                let r = await plain(method, url, body, type)
                if r.status == 200 { cache.remove(Self.key(doc, list: false)) }
                return r
            default: break
            }
        }
        // Remembered so that a start away from home does not leave the page thinking another painter was chosen.
        if method == "GET", path == "/api/engines" { return await copied("engines", path, url.query(percentEncoded: true), short: 8) }
        if method != "GET" || path.hasPrefix("/api/") { return await plain(method, url, body, type) }
        return await copied("site:" + path, path, nil, short: 4)
    }

    private func plain(_ method: String, _ url: URL, _ body: Data?, _ type: String?) async -> Reply {
        do { return try await send(method, url.path, url.query(percentEncoded: true), body, type, wait: body.map { $0.count > 200_000 ? 90 : 25 } ?? 25) }
        catch { return .text(503, "The Mac can't be reached.") }
    }

    private func document(_ doc: String, list: Bool) async -> Reply {
        await sendPositions()
        let root = list && doc.split(separator: "/").count == 3
        let r = await copied(Self.key(doc, list: list), "/api/db", Self.query(doc, list: list), short: 6) { [self] data, fresh in
            if root && fresh { learn(doc, data); return data }
            return fresh ? data : overlay(doc, data, list: list)
        }
        if root && r.status == 200 && reachable { keepBooks(doc, r.data) }
        return r
    }

    /// The Mac's answer, saved as it passes; or the saved copy.
    private func copied(_ key: String, _ path: String, _ query: String?, short: TimeInterval, _ adjust: (Data, Bool) -> Data = { d, _ in d }) async -> Reply {
        let have = cache.has(key)
        if !(have && Date() < downUntil), let r = try? await send("GET", path, query, nil, nil, wait: have ? short : 20) {
            if r.status == 200 { cache.put(key, .init(type: r.headers["Content-Type"] ?? "", policy: r.headers["Content-Security-Policy"]), r.data) }
            return Reply(status: r.status, headers: r.headers, data: r.status == 200 ? adjust(r.data, true) : r.data)
        }
        guard let (e, data) = cache.get(key) else { return .text(503, "The Mac can't be reached.") }
        var h = ["Content-Type": e.type]; h["Content-Security-Policy"] = e.policy
        return Reply(status: 200, headers: h, data: adjust(data, false))
    }

    private func picture(_ name: String, method: String) async -> Reply {
        guard name.wholeMatch(of: /[\w-]{36}\.jpg/) != nil else { return .text(404, "Not found") }
        if method == "DELETE" {
            let r = await plain("DELETE", base.appending(path: "pics/\(name)"), nil, nil)
            if r.status == 200 { cache.removePicture(name) }
            return r
        }
        if let d = cache.getPicture(name) { return Reply(status: 200, headers: ["Content-Type": "image/jpeg"], data: d) }
        guard let r = try? await send("GET", "/pics/" + name, nil, nil, nil, wait: 25) else { return .text(503, "The Mac can't be reached.") }
        if r.status == 200 && !near { cache.putPicture(name, r.data) }
        return r
    }

    private func send(_ method: String, _ path: String, _ query: String?, _ body: Data?, _ type: String?, wait: TimeInterval, thrifty: Bool = false) async throws -> Reply {
        var c = URLComponents(url: base, resolvingAgainstBaseURL: false)!
        c.path = path; c.percentEncodedQuery = query
        var q = URLRequest(url: c.url!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: wait)
        q.httpMethod = method; q.httpBody = body
        if thrifty { q.allowsExpensiveNetworkAccess = false; q.allowsConstrainedNetworkAccess = false }
        if let type { q.setValue(type, forHTTPHeaderField: "Content-Type") }
        do {
            let (data, r) = try await session.data(for: q)
            guard let h = r as? HTTPURLResponse, !(502...504).contains(h.statusCode) else { throw Unreachable() }
            note(true)
            var headers: [String: String] = [:]
            for k in ["Content-Type", "Content-Security-Policy", "X-Content-Type-Options", "Referrer-Policy"] { headers[k] = h.value(forHTTPHeaderField: k) }
            return Reply(status: h.statusCode, headers: headers, data: data)
        } catch {
            if !thrifty && !Task.isCancelled && (error as? URLError)?.code != .cancelled { note(false) }
            throw Unreachable()
        }
    }

    private func note(_ ok: Bool) {
        downUntil = ok ? .distantPast : Date().addingTimeInterval(12)
        if ok != reachable { reachable = ok; changed(ok) }
    }

    /// Asks the Mac for something small, to notice when it is back.
    func knock() async { _ = try? await send("GET", "/api/db", Self.query("data/users/me/settings", list: false), nil, nil, wait: 6) }

    // MARK: the place in each book

    static func isBook(_ doc: String) -> Bool { doc.wholeMatch(of: /data\/users\/[^\/]+\/b-[\w-]+/) != nil }
    static func key(_ doc: String, list: Bool) -> String { "db:\(doc)\(list ? "/*" : "")" }
    static func query(_ doc: String, list: Bool) -> String {
        "path=" + doc.addingPercentEncoding(withAllowedCharacters: .alphanumerics)! + (list ? "&list=1" : "")
    }

    private func putBook(_ doc: String, _ body: Data) async -> Reply {
        let v = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
        let here = Position(pos: v["pos"] as? Int ?? 0, opened: (v["opened"] as? NSNumber)?.doubleValue ?? 0, pending: false)
        await sendPositions()
        do {
            let r = try await send("PUT", "/api/db", Self.query(doc, list: false), body, "application/json", wait: 10)
            if r.status == 200 { remember(doc, here); known.insert(doc); cache.put(Self.key(doc, list: false), .init(type: "application/json"), Data(#"{"data":"#.utf8) + body + Data("}".utf8)) }
            return r
        } catch {
            guard positions[doc] != nil else { return .text(503, "The Mac can't be reached.") }   // a new book can't be kept here alone
            remember(doc, Position(pos: here.pos, opened: here.opened, pending: true))
            return .json(Data("{}".utf8))
        }
    }

    private func remember(_ doc: String, _ p: Position) {
        positions[doc] = p
        if let d = try? JSONEncoder().encode(positions) { cache.put("positions", .init(type: "application/json"), d) }
    }

    private func sendPositions() async {
        if let sending { await sending.value; return }
        guard positions.values.contains(where: \.pending), Date() >= downUntil else { return }
        let t = Task { await sendPending() }
        sending = t; await t.value; sending = nil
    }

    private func sendPending() async {
        for (doc, mine) in positions where mine.pending {
            guard let r = try? await send("GET", "/api/db", Self.query(doc, list: false), nil, nil, wait: 6) else { return }
            guard r.status == 200, let o = (try? JSONSerialization.jsonObject(with: r.data)) as? [String: Any] else { continue }
            guard var v = o["data"] as? [String: Any] else { positions[doc] = nil; continue }          // the book was removed elsewhere
            let opened = (v["opened"] as? NSNumber)?.doubleValue ?? 0
            if opened > mine.opened { remember(doc, Position(pos: v["pos"] as? Int ?? 0, opened: opened, pending: false)); continue }
            v["pos"] = mine.pos; v["opened"] = mine.opened
            guard let body = try? JSONSerialization.data(withJSONObject: v), let w = try? await send("PUT", "/api/db", Self.query(doc, list: false), body, "application/json", wait: 10) else { return }
            if w.status == 200, positions[doc]?.pos == mine.pos { remember(doc, Position(pos: mine.pos, opened: mine.opened, pending: false)) }
        }
    }

    private static func rows(_ data: Data) -> [(id: String, data: [String: Any])] {
        ((try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] ?? []).compactMap { r in
            guard let id = r["id"] as? String, let d = r["data"] as? [String: Any] else { return nil }
            return (id, d)
        }
    }

    private func learn(_ root: String, _ data: Data) {
        let l = Self.rows(data).filter { $0.id.hasPrefix("b-") }
        known = Set(l.map { root + "/" + $0.id })
        for b in l { let doc = root + "/" + b.id; if positions[doc]?.pending != true { positions[doc] = Position(pos: b.data["pos"] as? Int ?? 0, opened: (b.data["opened"] as? NSNumber)?.doubleValue ?? 0, pending: false) } }
        if let d = try? JSONEncoder().encode(positions) { cache.put("positions", .init(type: "application/json"), d) }
    }

    /// A saved copy may be older than the last place reached on this device.
    private func overlay(_ doc: String, _ data: Data, list: Bool) -> Data {
        if list {
            guard doc.split(separator: "/").count == 3, var l = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else { return data }
            for i in l.indices { if let id = l[i]["id"] as? String, let p = positions[doc + "/" + id], var d = l[i]["data"] as? [String: Any] { d["pos"] = p.pos; d["opened"] = p.opened; l[i]["data"] = d } }
            return (try? JSONSerialization.data(withJSONObject: l)) ?? data
        }
        guard let p = positions[doc], var o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], var d = o["data"] as? [String: Any] else { return data }
        d["pos"] = p.pos; d["opened"] = p.opened; o["data"] = d
        return (try? JSONSerialization.data(withJSONObject: o)) ?? data
    }

    /// True when another device has read on, or added or removed a book, since the page here was given its list.
    func movedElsewhere(root: String = "data/users/me") async -> Bool {
        guard !known.isEmpty, !positions.values.contains(where: \.pending),
              let r = try? await send("GET", "/api/db", Self.query(root, list: true), nil, nil, wait: 6), r.status == 200 else { return false }
        let l = Self.rows(r.data).filter { $0.id.hasPrefix("b-") }
        return Set(l.map { root + "/" + $0.id }) != known || l.contains { positions[root + "/" + $0.id]?.pos != ($0.data["pos"] as? Int ?? 0) }
    }

    // MARK: keeping every book on this device

    private func keepBooks(_ root: String, _ list: Data) {
        guard !near, !saving, Date().timeIntervalSince(savedAt) > 600 else { return }
        saving = true
        let books = Self.rows(list).filter { $0.id.hasPrefix("b-") }.map(\.id)
        Task(priority: .utility) { if await fetchAll(root, books) { savedAt = Date() }; saving = false }
    }

    /// Text, drawings and pictures of every book, on Wi-Fi only. Returns false if it was cut short.
    private func fetchAll(_ root: String, _ books: [String]) async -> Bool {
        var used = Set<String>()
        for b in books {
            for (doc, list, once) in [("\(b)/chunks", true, true), ("\(b)/scenes", true, false), ("\(b)/mem/looks", false, false), ("\(b)/mem/atlas", false, false)] {
                let doc = root + "/" + doc, key = Self.key(doc, list: list)
                if once && cache.has(key) { continue }
                guard let r = try? await send("GET", "/api/db", Self.query(doc, list: list), nil, nil, wait: 30, thrifty: true), r.status == 200 else { return false }
                if !once || r.data.count > 10 { cache.put(key, .init(type: "application/json"), r.data) }
                if !once { for m in String(decoding: r.data, as: UTF8.self).matches(of: /"([\w-]{36}\.jpg)"/) { used.insert(String(m.1)) } }
            }
        }
        for p in used where !cache.hasPicture(p) {
            guard let r = try? await send("GET", "/pics/" + p, nil, nil, nil, wait: 60, thrifty: true) else { return false }
            if r.status == 200 { cache.putPicture(p, r.data) }
        }
        for p in cache.pictures() where !used.contains(p) { cache.removePicture(p) }     // fetched again if it turns out to be needed
        return true
    }
}
