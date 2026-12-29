import Foundation

/// Carries the reader's requests to the helper on the Mac, and answers from saved copies or bundled files when the Mac is out of reach.
///
/// While away (or with no Mac configured), reading, adding local books, and reader settings continue locally on the device.
/// Reading positions, local books, and reading settings sync when the Mac is back; drawing and agent chat fail fast with 503.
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

    static let bundledSite: URL? = {
        guard let dir = Bundle.main.resourceURL?.appending(path: "Site", directoryHint: .isDirectory),
              FileManager.default.fileExists(atPath: dir.appending(path: "index.html").path) else { return nil }
        return dir
    }()
    private static let siteTypes: [String: String] = [
        "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css",
        "svg": "image/svg+xml", "jpg": "image/jpeg", "png": "image/png", "webmanifest": "application/manifest+json"
    ]
    private static let csp = "default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' blob: data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"

    private let base: URL?
    private let cache: DiskCache
    private let near: Bool                             // the library is on this very computer, so its pictures are not kept twice
    private let siteDir: URL?                          // bundled fallback copy of helper/site
    private let session: URLSession
    private let changed: @Sendable (Bool) -> Void      // told when the Mac goes out of reach or comes back
    private var positions: [String: Position]
    private var localBooks: Set<String>                // books added while offline, not yet uploaded to the Mac
    private var deletedLocal: Set<String> = []         // local-only books just removed, so follow-up deletes succeed
    private var pendingSettings: Data?                 // reader settings edited while offline (raw JSON object)
    private var known: Set<String> = []                // books in the last list the page was given
    private var downUntil: Date
    private(set) var reachable: Bool
    var hasAddress: Bool { base != nil }
    private var saving = false, savedAt = Date.distantPast
    private var sending: Task<Void, Never>?

    init(base: URL?, cache: DiskCache = DiskCache(), near: Bool = false, site: URL? = MacLink.bundledSite, changed: @escaping @Sendable (Bool) -> Void = { _ in }) {
        self.base = base; self.cache = cache; self.near = near; self.siteDir = site; self.changed = changed
        self.reachable = base != nil
        self.downUntil = base != nil ? .distantPast : .distantFuture
        let c = URLSessionConfiguration.ephemeral
        c.urlCache = nil; c.httpCookieStorage = nil; c.waitsForConnectivity = false; c.httpMaximumConnectionsPerHost = 8
        session = URLSession(configuration: c)
        positions = cache.get("positions").flatMap { try? JSONDecoder().decode([String: Position].self, from: $0.1) } ?? [:]
        localBooks = cache.get("local_books").flatMap { try? JSONDecoder().decode(Set<String>.self, from: $0.1) } ?? []
        pendingSettings = cache.get("local_settings")?.1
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
            case "PUT" where Self.isBookChunk(doc): return await putChunk(doc, body ?? Data())
            case "PUT" where Self.isSettings(doc): return await putSettings(doc, body ?? Data())
            case "DELETE": return await deleteDoc(doc, url: url)
            case "PUT":
                let r = await plain(method, url, body, type)
                if r.status == 200 { cache.remove(Self.key(doc, list: false)) }
                return r
            default: break
            }
        }
        // Remembered so that a start away from home does not leave the page thinking another painter was chosen.
        if method == "GET", path == "/api/engines" { return await copied("engines", path, url.query(percentEncoded: true), short: 2.5) }
        if method == "GET", path == "/api/series" {
            let r = await copied("series", path, nil, short: 2.5)
            return r.status == 200 ? r : .json(Data(#"{"version":1,"groups":[],"unlinked":[],"books":[],"needsAiDetect":false}"#.utf8))
        }
        if method != "GET" || path.hasPrefix("/api/") { return await plain(method, url, body, type) }
        return await siteAsset(path)
    }

    private func plain(_ method: String, _ url: URL, _ body: Data?, _ type: String?) async -> Reply {
        guard base != nil, Date() >= downUntil else { return .text(503, "The Mac can't be reached.") }
        do { return try await send(method, url.path, url.query(percentEncoded: true), body, type, wait: body.map { $0.count > 200_000 ? 90 : 25 } ?? 25) }
        catch { return .text(503, "The Mac can't be reached.") }
    }

    private func siteAsset(_ path: String) async -> Reply {
        let key = "site:" + path
        let bundled = loadBundled(path)
        let have = cache.has(key) || bundled != nil
        if base != nil, !(have && Date() < downUntil),
           let r = try? await send("GET", path, nil, nil, nil, wait: have ? 2.0 : 12.0) {
            if r.status == 200 { cache.put(key, .init(type: r.headers["Content-Type"] ?? "", policy: r.headers["Content-Security-Policy"]), r.data) }
            return r
        }
        let cached = cache.get(key), cachedAt = cache.date(key)
        if let (reply, bundledAt) = bundled, cached == nil || (cachedAt ?? .distantPast) < bundledAt { return reply }
        if let (e, data) = cached {
            var h = ["Content-Type": e.type]; h["Content-Security-Policy"] = e.policy
            return Reply(status: 200, headers: h, data: data)
        }
        return .text(503, "The Mac can't be reached.")
    }

    private func loadBundled(_ path: String) -> (Reply, Date)? {
        if path == "/private.js" {
            return (Reply(status: 200, headers: ["Content-Type": "text/javascript; charset=utf-8"], data: Data("var READER_PRIVATE = {};\n".utf8)), .distantPast)
        }
        guard let siteDir else { return nil }
        let name = path == "/" ? "index.html" : String(path.dropFirst())
        guard name.wholeMatch(of: /[\w.-]+/) != nil else { return nil }
        let file = siteDir.appending(path: name)
        guard let raw = try? Data(contentsOf: file) else { return nil }
        let ext = file.pathExtension.lowercased()
        guard let mime = Self.siteTypes[ext] else { return nil }
        var headers = ["Content-Type": mime]
        var data = raw
        if name == "index.html" {
            var html = String(decoding: raw, as: UTF8.self)
            if !html.contains("client.js") {
                html = html.replacingOccurrences(of: "<script src=\"art.js\">", with: "<script src=\"client.js\"></script><script src=\"art.js\">")
            }
            data = Data(html.utf8)
            headers["Content-Security-Policy"] = Self.csp
        }
        let mtime = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date ?? .distantPast
        return (Reply(status: 200, headers: headers, data: data), mtime)
    }

    private func document(_ doc: String, list: Bool) async -> Reply {
        // Book text chunks never change once saved, so a cached copy is answered right away.
        if list && Self.isBookChunks(doc), let (e, data) = cache.get(Self.key(doc, list: true)), data.count > 10 {
            var h = ["Content-Type": e.type.isEmpty ? "application/json" : e.type]; h["Content-Security-Policy"] = e.policy
            return Reply(status: 200, headers: h, data: data)
        }
        await sendPositions()
        let root = list && doc.split(separator: "/").count == 3
        let r = await copied(Self.key(doc, list: list), "/api/db", Self.query(doc, list: list), short: 2.5) { [self] data, fresh in
            if root && fresh {
                learn(doc, data)
                return (localBooks.isEmpty && pendingSettings == nil) ? data : overlay(doc, data, list: true)
            }
            return fresh ? data : overlay(doc, data, list: list)
        }
        if r.status == 200 {
            if root && reachable { keepBooks(doc, r.data) }
            return r
        }
        // Offline fallbacks so the library and books open cleanly even before a first sync.
        if root { return .json(overlay(doc, Data("[]".utf8), list: true)) }
        if list && Self.isBookScenes(doc) { return .json(Data("[]".utf8)) }
        if !list && (Self.isBookMem(doc) || Self.isSettings(doc)) { return .json(Data(#"{"data":null}"#.utf8)) }
        return r
    }

    /// The Mac's answer, saved as it passes; or the saved copy.
    private func copied(_ key: String, _ path: String, _ query: String?, short: TimeInterval, _ adjust: (Data, Bool) -> Data = { d, _ in d }) async -> Reply {
        let have = cache.has(key)
        if base != nil, Date() >= downUntil,
           let r = try? await send("GET", path, query, nil, nil, wait: have ? short : 12) {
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
            guard let base else { return .text(503, "The Mac can't be reached.") }
            let r = await plain("DELETE", base.appending(path: "pics/\(name)"), nil, nil)
            if r.status == 200 { cache.removePicture(name) }
            return r
        }
        if let d = cache.getPicture(name) { return Reply(status: 200, headers: ["Content-Type": "image/jpeg"], data: d) }
        guard base != nil, Date() >= downUntil else { return .text(503, "The Mac can't be reached.") }
        guard let r = try? await send("GET", "/pics/" + name, nil, nil, nil, wait: 25) else { return .text(503, "The Mac can't be reached.") }
        if r.status == 200 && !near { cache.putPicture(name, r.data) }
        return r
    }

    private func send(_ method: String, _ path: String, _ query: String?, _ body: Data?, _ type: String?, wait: TimeInterval, thrifty: Bool = false) async throws -> Reply {
        guard let base else { throw Unreachable() }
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
        guard base != nil else { return }
        downUntil = ok ? .distantPast : Date().addingTimeInterval(18)
        if ok != reachable { reachable = ok; changed(ok) }
    }

    /// Asks the Mac for something small, to notice when it is back.
    func knock() async {
        guard base != nil else { return }
        guard (try? await send("GET", "/api/db", Self.query("data/users/me/settings", list: false), nil, nil, wait: 4)) != nil else { return }
        await sendPositions()
    }

    // MARK: the place in each book, local books, and reader settings

    static func isBook(_ doc: String) -> Bool { doc.wholeMatch(of: /data\/users\/[^\/]+\/b-[\w-]+/) != nil }
    static func isBookChunks(_ doc: String) -> Bool { doc.wholeMatch(of: /data\/users\/[^\/]+\/b-[\w-]+\/chunks/) != nil }
    static func isBookChunk(_ doc: String) -> Bool { doc.wholeMatch(of: /data\/users\/[^\/]+\/b-[\w-]+\/chunks\/[\w-]+/) != nil }
    static func isBookScenes(_ doc: String) -> Bool { doc.wholeMatch(of: /data\/users\/[^\/]+\/b-[\w-]+\/scenes/) != nil }
    static func isBookMem(_ doc: String) -> Bool { doc.wholeMatch(of: /data\/users\/[^\/]+\/b-[\w-]+\/mem\/[\w-]+/) != nil }
    static func isSettings(_ doc: String) -> Bool { doc.wholeMatch(of: /data\/users\/[^\/]+\/settings/) != nil }
    static func key(_ doc: String, list: Bool) -> String { "db:\(doc)\(list ? "/*" : "")" }
    static func query(_ doc: String, list: Bool) -> String {
        "path=" + doc.addingPercentEncoding(withAllowedCharacters: .alphanumerics)! + (list ? "&list=1" : "")
    }

    private static func bookPrefix(_ doc: String) -> String? {
        let parts = doc.split(separator: "/")
        guard parts.count >= 4, parts[0] == "data", parts[1] == "users", parts[3].hasPrefix("b-") else { return nil }
        return parts.prefix(4).joined(separator: "/")
    }

    private func putBook(_ doc: String, _ body: Data) async -> Reply {
        var v = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
        v.removeValue(forKey: "localOnly")
        let cleanBody = (try? JSONSerialization.data(withJSONObject: v)) ?? body
        let here = Position(pos: v["pos"] as? Int ?? 0, opened: (v["opened"] as? NSNumber)?.doubleValue ?? 0, pending: false)
        await sendPositions()
        if base != nil, Date() >= downUntil, !localBooks.contains(doc) {
            do {
                let r = try await send("PUT", "/api/db", Self.query(doc, list: false), cleanBody, "application/json", wait: 10)
                if r.status == 200 {
                    remember(doc, here); known.insert(doc)
                    cache.put(Self.key(doc, list: false), .init(type: "application/json"), Data(#"{"data":"#.utf8) + cleanBody + Data("}".utf8))
                }
                return r
            } catch {}
        }
        // Offline (or local-only book): update reading position of synced books, or save a newly added local file book.
        if localBooks.contains(doc) || (positions[doc] == nil && v["kind"] as? String == "file" && v["total"] != nil) {
            cache.put(Self.key(doc, list: false), .init(type: "application/json"), Data(#"{"data":"#.utf8) + cleanBody + Data("}".utf8))
            localBooks.insert(doc); saveLocalBooks()
            remember(doc, Position(pos: here.pos, opened: here.opened, pending: true))
            return .json(Data("{}".utf8))
        }
        guard positions[doc] != nil else { return .text(503, "The Mac can't be reached.") }
        remember(doc, Position(pos: here.pos, opened: here.opened, pending: true))
        return .json(Data("{}".utf8))
    }

    private func putChunk(_ doc: String, _ body: Data) async -> Reply {
        if base != nil, Date() >= downUntil {
            do {
                let r = try await send("PUT", "/api/db", Self.query(doc, list: false), body, "application/json", wait: 30)
                if r.status == 200 { cacheChunk(doc, body) }
                return r
            } catch {}
        }
        cacheChunk(doc, body)
        return .json(Data("{}".utf8))
    }

    private func cacheChunk(_ doc: String, _ body: Data) {
        let parts = doc.split(separator: "/")
        guard parts.count == 6, let chunkObj = try? JSONSerialization.jsonObject(with: body) else { return }
        let chunkId = String(parts[5]), listDoc = parts.prefix(5).joined(separator: "/"), listKey = Self.key(listDoc, list: true)
        var rows = (cache.get(listKey).flatMap { try? JSONSerialization.jsonObject(with: $0.1) } as? [[String: Any]]) ?? []
        rows.removeAll { ($0["id"] as? String) == chunkId }
        rows.append(["id": chunkId, "data": chunkObj])
        rows.sort { ($0["id"] as? String ?? "") < ($1["id"] as? String ?? "") }
        if let data = try? JSONSerialization.data(withJSONObject: rows) {
            cache.put(listKey, .init(type: "application/json"), data)
        }
    }

    private func putSettings(_ doc: String, _ body: Data) async -> Reply {
        if base != nil, Date() >= downUntil {
            do {
                let r = try await send("PUT", "/api/db", Self.query(doc, list: false), body, "application/json", wait: 10)
                if r.status == 200 {
                    cache.put(Self.key(doc, list: false), .init(type: "application/json"), Data(#"{"data":"#.utf8) + body + Data("}".utf8))
                    if pendingSettings != nil { pendingSettings = nil; savePendingSettings() }
                }
                return r
            } catch {}
        }
        cache.put(Self.key(doc, list: false), .init(type: "application/json"), Data(#"{"data":"#.utf8) + body + Data("}".utf8))
        pendingSettings = body; savePendingSettings()
        return .json(Data("{}".utf8))
    }

    private func deleteDoc(_ doc: String, url: URL) async -> Reply {
        if let book = Self.bookPrefix(doc), localBooks.contains(book) || deletedLocal.contains(book) {
            cache.remove(Self.key(doc, list: false))
            if doc == book {
                localBooks.remove(book); saveLocalBooks()
                deletedLocal.insert(book)
                positions[book] = nil; savePositions()
                for sub in ["chunks", "scenes"] { cache.remove(Self.key(book + "/" + sub, list: true)) }
                for sub in ["looks", "atlas", "chat"] { cache.remove(Self.key(book + "/mem/" + sub, list: false)) }
            }
            return .json(Data("{}".utf8))
        }
        let r = await plain("DELETE", url, nil, nil)
        if r.status == 200 { cache.remove(Self.key(doc, list: false)) }
        return r
    }

    private func remember(_ doc: String, _ p: Position) { positions[doc] = p; savePositions() }
    private func savePositions() { if let d = try? JSONEncoder().encode(positions) { cache.put("positions", .init(type: "application/json"), d) } }
    private func saveLocalBooks() { if let d = try? JSONEncoder().encode(localBooks) { cache.put("local_books", .init(type: "application/json"), d) } }
    private func savePendingSettings() {
        if let pendingSettings { cache.put("local_settings", .init(type: "application/json"), pendingSettings) }
        else { cache.remove("local_settings") }
    }

    private func sendPositions() async {
        if let sending { await sending.value; return }
        let hasWork = !localBooks.isEmpty || pendingSettings != nil || positions.values.contains(where: \.pending)
        guard base != nil, hasWork, Date() >= downUntil else { return }
        let t = Task { await sendPending() }
        sending = t; await t.value; sending = nil
    }

    private func sendPending() async {
        // 1. Upload books that were added locally while offline.
        for doc in Array(localBooks) {
            let chunksKey = Self.key(doc + "/chunks", list: true)
            let chunks = cache.get(chunksKey).map { Self.rows($0.1) } ?? []
            var chunksOk = true
            for ch in chunks {
                guard let body = try? JSONSerialization.data(withJSONObject: ch.data),
                      let w = try? await send("PUT", "/api/db", Self.query("\(doc)/chunks/\(ch.id)", list: false), body, "application/json", wait: 30) else { return }
                if w.status != 200 { chunksOk = false; break }
            }
            guard chunksOk else { continue }
            guard let (_, raw) = cache.get(Self.key(doc, list: false)),
                  let o = (try? JSONSerialization.jsonObject(with: raw)) as? [String: Any],
                  var v = o["data"] as? [String: Any] else { localBooks.remove(doc); saveLocalBooks(); continue }
            v.removeValue(forKey: "localOnly")
            if let p = positions[doc] { v["pos"] = p.pos; v["opened"] = p.opened }
            guard let body = try? JSONSerialization.data(withJSONObject: v),
                  let w = try? await send("PUT", "/api/db", Self.query(doc, list: false), body, "application/json", wait: 15) else { return }
            if w.status == 200 {
                localBooks.remove(doc); saveLocalBooks()
                known.insert(doc)
                if let p = positions[doc] { remember(doc, Position(pos: p.pos, opened: p.opened, pending: false)) }
            }
        }
        // 2. Merge offline reading settings (text size / view) onto the Mac's settings without clobbering Mac-only choices.
        if let raw = pendingSettings {
            let sDoc = "data/users/me/settings"
            if let local = (try? JSONSerialization.jsonObject(with: raw)) as? [String: Any] {
                guard let r = try? await send("GET", "/api/db", Self.query(sDoc, list: false), nil, nil, wait: 6) else { return }
                if r.status == 200 {
                    var merged = (((try? JSONSerialization.jsonObject(with: r.data)) as? [String: Any])?["data"] as? [String: Any]) ?? local
                    for k in ["size", "look"] { if let val = local[k] { merged[k] = val } }
                    guard let body = try? JSONSerialization.data(withJSONObject: merged),
                          let w = try? await send("PUT", "/api/db", Self.query(sDoc, list: false), body, "application/json", wait: 10) else { return }
                    if w.status == 200 {
                        cache.put(Self.key(sDoc, list: false), .init(type: "application/json"), Data(#"{"data":"#.utf8) + body + Data("}".utf8))
                        pendingSettings = nil; savePendingSettings()
                    }
                }
            } else {
                pendingSettings = nil; savePendingSettings()
            }
        }
        // 3. Send pending reading positions for already-synced books.
        for (doc, mine) in positions where mine.pending && !localBooks.contains(doc) {
            guard let r = try? await send("GET", "/api/db", Self.query(doc, list: false), nil, nil, wait: 6) else { return }
            guard r.status == 200, let o = (try? JSONSerialization.jsonObject(with: r.data)) as? [String: Any] else { continue }
            guard var v = o["data"] as? [String: Any] else { positions[doc] = nil; savePositions(); continue }          // the book was removed elsewhere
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
        savePositions()
    }

    /// A saved copy may be older than the last place reached on this device, or miss locally-added books and settings.
    private func overlay(_ doc: String, _ data: Data, list: Bool) -> Data {
        if list {
            guard doc.split(separator: "/").count == 3, var l = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else { return data }
            var seen = Set<String>()
            for i in l.indices {
                guard let id = l[i]["id"] as? String else { continue }
                seen.insert(id)
                if let p = positions[doc + "/" + id], var d = l[i]["data"] as? [String: Any] {
                    d["pos"] = p.pos; d["opened"] = p.opened
                    if localBooks.contains(doc + "/" + id) { d["localOnly"] = true }
                    l[i]["data"] = d
                } else if id == "settings", let raw = pendingSettings,
                          let sd = (try? JSONSerialization.jsonObject(with: raw)) as? [String: Any] {
                    l[i]["data"] = sd
                }
            }
            if !seen.contains("settings") {
                if let raw = pendingSettings, let sd = (try? JSONSerialization.jsonObject(with: raw)) as? [String: Any] {
                    l.append(["id": "settings", "data": sd])
                } else if let (_, raw) = cache.get(Self.key(doc + "/settings", list: false)),
                          let sd = ((try? JSONSerialization.jsonObject(with: raw)) as? [String: Any])?["data"] as? [String: Any] {
                    l.append(["id": "settings", "data": sd])
                }
            }
            for bDoc in localBooks.sorted() where bDoc.hasPrefix(doc + "/") {
                let id = String(bDoc.dropFirst(doc.count + 1))
                guard !id.contains("/"), !seen.contains(id),
                      let (_, raw) = cache.get(Self.key(bDoc, list: false)),
                      var d = ((try? JSONSerialization.jsonObject(with: raw)) as? [String: Any])?["data"] as? [String: Any] else { continue }
                if let p = positions[bDoc] { d["pos"] = p.pos; d["opened"] = p.opened }
                d["localOnly"] = true
                l.append(["id": id, "data": d])
            }
            return (try? JSONSerialization.data(withJSONObject: l)) ?? data
        }
        if Self.isSettings(doc), let raw = pendingSettings { return Data(#"{"data":"#.utf8) + raw + Data("}".utf8) }
        guard let p = positions[doc], var o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], var d = o["data"] as? [String: Any] else { return data }
        d["pos"] = p.pos; d["opened"] = p.opened
        if localBooks.contains(doc) { d["localOnly"] = true }
        o["data"] = d
        return (try? JSONSerialization.data(withJSONObject: o)) ?? data
    }

    /// True when another device has read on, or added or removed a book, since the page here was given its list.
    func movedElsewhere(root: String = "data/users/me") async -> Bool {
        guard base != nil, !known.isEmpty, localBooks.isEmpty, !positions.values.contains(where: \.pending),
              let r = try? await send("GET", "/api/db", Self.query(root, list: true), nil, nil, wait: 6), r.status == 200 else { return false }
        let l = Self.rows(r.data).filter { $0.id.hasPrefix("b-") }
        return Set(l.map { root + "/" + $0.id }) != known || l.contains { positions[root + "/" + $0.id]?.pos != ($0.data["pos"] as? Int ?? 0) }
    }

    // MARK: keeping every book on this device

    private func keepBooks(_ root: String, _ list: Data) {
        guard !near, !saving, base != nil, Date().timeIntervalSince(savedAt) > 600 else { return }
        saving = true
        let books = Self.rows(list).filter { $0.id.hasPrefix("b-") }.map(\.id)
        Task(priority: .utility) { if await fetchAll(root, books) { savedAt = Date() }; saving = false }
    }

    /// Text, drawings, and metadata of every book (always), plus pictures on Wi-Fi. Returns false if cut short.
    private func fetchAll(_ root: String, _ books: [String]) async -> Bool {
        var used = Set<String>(), complete = true
        if let r = try? await send("GET", "/api/series", nil, nil, nil, wait: 15), r.status == 200 {
            cache.put("series", .init(type: "application/json"), r.data)
        }
        if let r = try? await send("GET", "/api/db", Self.query(root + "/settings", list: false), nil, nil, wait: 15), r.status == 200 {
            cache.put(Self.key(root + "/settings", list: false), .init(type: "application/json"), r.data)
        }
        for b in books {
            for (doc, list, once) in [("\(b)/chunks", true, true), ("\(b)/scenes", true, false), ("\(b)/mem/looks", false, false), ("\(b)/mem/atlas", false, false), ("\(b)/mem/chat", false, false)] {
                let doc = root + "/" + doc, key = Self.key(doc, list: list)
                if once && cache.has(key) { continue }
                guard let r = try? await send("GET", "/api/db", Self.query(doc, list: list), nil, nil, wait: 30) else {
                    if !reachable { return false }
                    complete = false; continue
                }
                if r.status == 200 {
                    if !once || r.data.count > 10 { cache.put(key, .init(type: "application/json"), r.data) }
                    if !once { for m in String(decoding: r.data, as: UTF8.self).matches(of: /"([\w-]{36}\.jpg)"/) { used.insert(String(m.1)) } }
                } else {
                    complete = false
                }
            }
        }
        for p in used where !cache.hasPicture(p) {
            guard let r = try? await send("GET", "/pics/" + p, nil, nil, nil, wait: 60, thrifty: true) else { return false }
            if r.status == 200 { cache.putPicture(p, r.data) }
        }
        if complete {
            for p in cache.pictures() where !used.contains(p) { cache.removePicture(p) }     // fetched again if it turns out to be needed
        }
        return complete
    }
}
