import XCTest
@testable import Phantastic

/// Talks to Tests/mock/mock_helper.py, which scripts/test.sh starts on port 8898 with an empty library.
final class MacLinkTests: XCTestCase {
    private let base = URL(string: "http://127.0.0.1:8898")!, dead = URL(string: "http://127.0.0.1:9")!
    private let book = "data/users/me/b-test", root = "data/users/me"
    private var dir: URL!

    override func setUp() async throws {
        dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try await put(["id": "b-test", "kind": "file", "title": "T", "pos": 3, "opened": 100, "total": 9])
    }
    private func put(_ v: [String: Any]) async throws {
        var q = URLRequest(url: URL(string: base.absoluteString + "/api/db?" + MacLink.query(book, list: false))!)
        q.httpMethod = "PUT"; q.httpBody = try JSONSerialization.data(withJSONObject: v)
        _ = try await URLSession.shared.data(for: q)
    }
    private func onMac() async throws -> [String: Any] {
        let (d, _) = try await URLSession.shared.data(from: URL(string: base.absoluteString + "/api/db?" + MacLink.query(book, list: false))!)
        return try XCTUnwrap((JSONSerialization.jsonObject(with: d) as? [String: Any])?["data"] as? [String: Any])
    }
    private func link(_ u: URL) -> MacLink { MacLink(base: u, cache: DiskCache(root: dir)) }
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
        try await put(["id": "b-test", "title": "T", "pos": 8, "opened": 300])
        _ = await link(base).answer(method: "GET", url: url(root, list: true), body: nil, type: nil)
        let m = try await onMac(); XCTAssertEqual(m["pos"] as? Int, 8)
    }

    func testNoticesReadingOnAnotherDevice() async throws {
        let a = link(base); _ = await a.answer(method: "GET", url: url(root, list: true), body: nil, type: nil)
        var moved = await a.movedElsewhere(); XCTAssertFalse(moved)
        _ = await a.answer(method: "PUT", url: url(book), body: body(pos: 5, opened: 200), type: nil)
        moved = await a.movedElsewhere(); XCTAssertFalse(moved)
        try await put(["id": "b-test", "title": "T", "pos": 6, "opened": 200])
        moved = await a.movedElsewhere(); XCTAssertTrue(moved)
    }

    func testOtherChangesFailPlainlyWhenAway() async throws {
        let b = link(dead)
        let s = await b.answer(method: "PUT", url: url("data/users/me/settings"), body: Data("{}".utf8), type: nil); XCTAssertEqual(s.status, 503)
        let n = await b.answer(method: "PUT", url: url("data/users/me/b-new"), body: Data("{}".utf8), type: nil); XCTAssertEqual(n.status, 503)
        let g = await b.answer(method: "GET", url: URL(string: "reader://app/")!, body: nil, type: nil); XCTAssertEqual(g.status, 503)
    }
}
