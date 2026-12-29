import XCTest
@testable import Phantastic

/// Talks to Tests/mock/mock_helper.py, which scripts/test.sh starts on port 8898 with an empty library.
final class MacLinkTests: XCTestCase {
    private let base = URL(string: "http://127.0.0.1:8898")!, dead = URL(string: "http://127.0.0.1:9")!
    private let book = "data/users/me/b-test", root = "data/users/me"
    private var dir: URL!

    override func setUp() async throws {
        dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try await put(book, ["id": "b-test", "kind": "file", "title": "T", "pos": 3, "opened": 100, "total": 9])
    }
    private func put(_ doc: String, _ v: [String: Any]) async throws {
        var q = URLRequest(url: URL(string: base.absoluteString + "/api/db?" + MacLink.query(doc, list: false))!)
        q.httpMethod = "PUT"; q.httpBody = try JSONSerialization.data(withJSONObject: v)
        _ = try await URLSession.shared.data(for: q)
    }
    private func onMac(_ doc: String? = nil) async throws -> [String: Any] {
        let (d, _) = try await URLSession.shared.data(from: URL(string: base.absoluteString + "/api/db?" + MacLink.query(doc ?? book, list: false))!)
        return try XCTUnwrap((JSONSerialization.jsonObject(with: d) as? [String: Any])?["data"] as? [String: Any])
    }
    private func link(_ u: URL?) -> MacLink { MacLink(base: u, cache: DiskCache(root: dir)) }
    private func url(_ doc: String, list: Bool = false) -> URL { URL(string: "reader://app/api/db?" + MacLink.query(doc, list: list))! }
    private func body(pos: Int, opened: Int) -> Data { try! JSONSerialization.data(withJSONObject: ["id": "b-test", "title": "stale", "pos": pos, "opened": opened]) }

    func testReadsSavedCopyWhenAwayWithTheLatestPlace() async throws {
        let a = link(base); let r = await a.answer(method: "GET", url: url(root, list: true), body: nil, type: nil); XCTAssertEqual(r.status, 200)
        let b = link(dead); let w = await b.answer(method: "PUT", url: url(book), body: body(pos: 7, opened: 200), type: nil); XCTAssertEqual(w.status, 200)
        let l = await b.answer(method: "GET", url: url(root, list: true), body: nil, type: nil); XCTAssertEqual(l.status, 200)
        let rows = try XCTUnwrap(JSONSerialization.jsonObject(with: l.data) as? [[String: Any]])
        XCTAssertEqual((rows.first { $0["id"] as? String == "b-test" }?["data"] as? [String: Any])?["pos"] as? Int, 7)
        // back at home: only the place is sent, the rest of the book's record is left as the Mac has it
        let c = link(base); _ = await c.answer(method: "GET", url: url(root, list: true), body: nil, type: nil)
        let m = try await onMac(); XCTAssertEqual(m["pos"] as? Int, 7); XCTAssertEqual(m["title"] as? String, "T")
    }

    func testPlaceFromAnotherDeviceWinsWhenOpenedLater() async throws {
        _ = await link(base).answer(method: "GET", url: url(root, list: true), body: nil, type: nil)
        _ = await link(dead).answer(method: "PUT", url: url(book), body: body(pos: 7, opened: 200), type: nil)
        try await put(book, ["id": "b-test", "title": "T", "pos": 8, "opened": 300])
        _ = await link(base).answer(method: "GET", url: url(root, list: true), body: nil, type: nil)
        let m = try await onMac(); XCTAssertEqual(m["pos"] as? Int, 8)
    }

    func testNoticesReadingOnAnotherDevice() async throws {
        let a = link(base); _ = await a.answer(method: "GET", url: url(root, list: true), body: nil, type: nil)
        var moved = await a.movedElsewhere(); XCTAssertFalse(moved)
        _ = await a.answer(method: "PUT", url: url(book), body: body(pos: 5, opened: 200), type: nil)
        moved = await a.movedElsewhere(); XCTAssertFalse(moved)
        try await put(book, ["id": "b-test", "title": "T", "pos": 6, "opened": 200])
        moved = await a.movedElsewhere(); XCTAssertTrue(moved)
    }

    func testDrawingAndChatFailPlainlyWhenAway() async throws {
        let b = link(dead)
        let w = await b.answer(method: "POST", url: URL(string: "reader://app/api/work/b-test/draw")!, body: Data("{}".utf8), type: "application/json"); XCTAssertEqual(w.status, 503)
        let c = await b.answer(method: "POST", url: URL(string: "reader://app/api/chat")!, body: Data("{}".utf8), type: "application/json"); XCTAssertEqual(c.status, 503)
        let p = await b.answer(method: "POST", url: URL(string: "reader://app/api/paint")!, body: Data("{}".utf8), type: "application/json"); XCTAssertEqual(p.status, 503)
        let s = await b.answer(method: "PUT", url: url("data/users/me/b-screen"), body: Data(#"{"id":"b-screen","kind":"screen"}"#.utf8), type: nil); XCTAssertEqual(s.status, 503)
    }

    func testServesBundledSiteWhenMacIsOfflineOrUnconfigured() async throws {
        let offline = link(nil)
        let reachable = await offline.reachable
        let hasAddress = await offline.hasAddress
        XCTAssertFalse(reachable); XCTAssertFalse(hasAddress)
        let home = await offline.answer(method: "GET", url: URL(string: "reader://app/")!, body: nil, type: nil)
        XCTAssertEqual(home.status, 200)
        let html = String(decoding: home.data, as: UTF8.self)
        XCTAssertTrue(html.contains("client.js"))
        XCTAssertTrue(html.contains("app.js"))
        let priv = await offline.answer(method: "GET", url: URL(string: "reader://app/private.js")!, body: nil, type: nil)
        XCTAssertEqual(priv.status, 200)
        let lib = await offline.answer(method: "GET", url: url(root, list: true), body: nil, type: nil)
        XCTAssertEqual(lib.status, 200)
        XCTAssertEqual(String(decoding: lib.data, as: UTF8.self), "[]")
        let ser = await offline.answer(method: "GET", url: URL(string: "reader://app/api/series")!, body: nil, type: nil)
        XCTAssertEqual(ser.status, 200)
    }

    func testOfflineFallbacksForMissingScenesAndMemory() async throws {
        let offline = link(nil)
        let scenes = await offline.answer(method: "GET", url: url(book + "/scenes", list: true), body: nil, type: nil)
        XCTAssertEqual(scenes.status, 200)
        XCTAssertEqual(String(decoding: scenes.data, as: UTF8.self), "[]")
        for sub in ["looks", "atlas", "chat"] {
            let m = await offline.answer(method: "GET", url: url("\(book)/mem/\(sub)"), body: nil, type: nil)
            XCTAssertEqual(m.status, 200)
            XCTAssertEqual(String(decoding: m.data, as: UTF8.self), #"{"data":null}"#)
        }
    }

    func testAddsReadsDeletesAndSyncsLocalBookOffline() async throws {
        let localId = "b-local1", localDoc = root + "/" + localId
        let dropId = "b-localdrop", dropDoc = root + "/" + dropId
        let offline = link(dead)
        let chunkBody = try JSONSerialization.data(withJSONObject: ["b": ["hChapter 1", "pOnce upon a time."]])
        let bookBody = try JSONSerialization.data(withJSONObject: ["id": localId, "kind": "file", "title": "Offline Tale", "chapters": [["title": "Chapter 1", "at": 0]], "total": 2, "chunks": 1, "pos": 0, "opened": 150])
        let r1 = await offline.answer(method: "PUT", url: url(localDoc + "/chunks/c000"), body: chunkBody, type: "application/json"); XCTAssertEqual(r1.status, 200)
        let r2 = await offline.answer(method: "PUT", url: url(localDoc), body: bookBody, type: "application/json"); XCTAssertEqual(r2.status, 200)
        // Update reading position offline and persist across a fresh MacLink instance
        let movedBody = try JSONSerialization.data(withJSONObject: ["id": localId, "kind": "file", "title": "Offline Tale", "total": 2, "chunks": 1, "pos": 1, "opened": 250])
        let r3 = await offline.answer(method: "PUT", url: url(localDoc), body: movedBody, type: "application/json"); XCTAssertEqual(r3.status, 200)
        // Add and remove another local-only book while offline
        let dropBook = try JSONSerialization.data(withJSONObject: ["id": dropId, "kind": "file", "title": "Temp", "total": 2, "chunks": 1, "pos": 0, "opened": 160])
        let r4 = await offline.answer(method: "PUT", url: url(dropDoc + "/chunks/c000"), body: chunkBody, type: "application/json"); XCTAssertEqual(r4.status, 200)
        let r5 = await offline.answer(method: "PUT", url: url(dropDoc), body: dropBook, type: "application/json"); XCTAssertEqual(r5.status, 200)
        let r6 = await offline.answer(method: "DELETE", url: url(dropDoc), body: nil, type: nil); XCTAssertEqual(r6.status, 200)
        let r7 = await offline.answer(method: "DELETE", url: url(dropDoc), body: nil, type: nil); XCTAssertEqual(r7.status, 200)

        let reopened = link(dead)
        let listReply = await reopened.answer(method: "GET", url: url(root, list: true), body: nil, type: nil)
        XCTAssertEqual(listReply.status, 200)
        let rows = try XCTUnwrap(JSONSerialization.jsonObject(with: listReply.data) as? [[String: Any]])
        let localRow = try XCTUnwrap(rows.first { $0["id"] as? String == localId }?["data"] as? [String: Any])
        XCTAssertEqual(localRow["pos"] as? Int, 1)
        XCTAssertEqual(localRow["localOnly"] as? Bool, true)
        XCTAssertNil(rows.first { $0["id"] as? String == dropId })
        let chunksReply = await reopened.answer(method: "GET", url: url(localDoc + "/chunks", list: true), body: nil, type: nil)
        XCTAssertEqual(chunksReply.status, 200)
        let chunkRows = try XCTUnwrap(JSONSerialization.jsonObject(with: chunksReply.data) as? [[String: Any]])
        XCTAssertEqual(chunkRows.count, 1)

        // Mac comes back online: local book and chunks upload cleanly, and localOnly is stripped
        let online = link(base)
        let syncedList = await online.answer(method: "GET", url: url(root, list: true), body: nil, type: nil)
        XCTAssertEqual(syncedList.status, 200)
        let remoteBook = try await onMac(localDoc)
        XCTAssertEqual(remoteBook["title"] as? String, "Offline Tale")
        XCTAssertEqual(remoteBook["pos"] as? Int, 1)
        XCTAssertNil(remoteBook["localOnly"])
        let remoteChunk = try await onMac(localDoc + "/chunks/c000")
        XCTAssertEqual((remoteChunk["b"] as? [String])?.count, 2)
    }

    func testSavesAndMergesReadingSettingsOffline() async throws {
        let settingsDoc = root + "/settings"
        try await put(settingsDoc, ["size": 19, "by": "codex", "pic": "mix"])
        _ = await link(base).answer(method: "GET", url: url(root, list: true), body: nil, type: nil)

        let offline = link(dead)
        let updated = try JSONSerialization.data(withJSONObject: ["size": 24, "look": "above", "by": "agy", "pic": "paint"])
        let rs = await offline.answer(method: "PUT", url: url(settingsDoc), body: updated, type: "application/json"); XCTAssertEqual(rs.status, 200)

        let reopened = link(dead)
        let l = await reopened.answer(method: "GET", url: url(root, list: true), body: nil, type: nil)
        let rows = try XCTUnwrap(JSONSerialization.jsonObject(with: l.data) as? [[String: Any]])
        let s = try XCTUnwrap(rows.first { $0["id"] as? String == "settings" }?["data"] as? [String: Any])
        XCTAssertEqual(s["size"] as? Int, 24)

        // Reconnect: reading fields (size, look) merge onto Mac without overwriting Mac's by/pic
        _ = await link(base).answer(method: "GET", url: url(root, list: true), body: nil, type: nil)
        let remote = try await onMac(settingsDoc)
        XCTAssertEqual(remote["size"] as? Int, 24)
        XCTAssertEqual(remote["look"] as? String, "above")
        XCTAssertEqual(remote["by"] as? String, "codex")
        XCTAssertEqual(remote["pic"] as? String, "mix")
    }
}
