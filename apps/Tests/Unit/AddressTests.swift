import XCTest
@testable import Phantastic

final class AddressTests: XCTestCase {
    private func read(_ s: String) -> String? { Address.read(s)?.absoluteString }

    func testReadsWhatPeopleType() {
        XCTAssertEqual(read(" mac.example.ts.net:10000 "), "https://mac.example.ts.net:10000")
        XCTAssertEqual(read("https://mac.example.ts.net:10000/#page"), "https://mac.example.ts.net:10000")
        XCTAssertEqual(read("http://mac.example.ts.net:10000"), "https://mac.example.ts.net:10000")     // never plain http to another computer
        XCTAssertEqual(read("localhost"), "http://localhost:8893")
        XCTAssertEqual(read("http://127.0.0.1:8899/"), "http://127.0.0.1:8899")
    }
    func testRefusesWhatIsNoAddress() {
        for s in ["", "  ", "my mac", "mac", "someone@example.com", "https://"] { XCTAssertNil(Address.read(s), s) }
    }
    func testEveryLibraryHasItsOwnCopies() {
        let a = Address.read("one.example.ts.net:10000"), b = Address.read("two.example.ts.net:10000")
        XCTAssertNotEqual(Address.copies(a), Address.copies(b))
        XCTAssertEqual(Address.copies(Address.usual).lastPathComponent, "Copies")
    }
}
