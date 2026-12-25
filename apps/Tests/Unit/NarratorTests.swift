import AVFoundation
import XCTest
@testable import Phantastic

@MainActor
final class NarratorTests: XCTestCase {
    func testGoesOnFromTheStartOfTheSentence() {
        let t = "It was dark. \u{201C}Who’s there?\u{201D} asked the baker. Nobody answered him." as NSString
        XCTAssertEqual(Narrator.sentenceStart(t, 3), 0)
        XCTAssertEqual(Narrator.sentenceStart(t, t.length - 4), t.range(of: "Nobody").location)
        XCTAssertEqual(Narrator.sentenceStart("", 0), 0)
    }

    func testVoicesAreForTheBooksLanguageBestFirst() {
        XCTAssertEqual(Narrator.language(of: "The baker had walked to the harbour before breakfast, carrying two loaves under each arm."), "en")
        let v = Narrator.voices(for: "en")
        XCTAssertFalse(v.isEmpty)
        XCTAssertTrue(v.allSatisfy { $0.language.hasPrefix("en") })
        XCTAssertEqual(v.map(\.quality.rawValue), v.map(\.quality.rawValue).sorted(by: >))
    }

    func testSpeaksInOrderAndReportsPlaces() async throws {
        setenv("READER_QUIET", "1", 1)
        let n = Narrator(); var said: [String] = []
        n.tell = { said.append($0) }
        n.load(book: "b", title: "T", items: [.init(i: 4, text: "One.", heading: true), .init(i: 6, text: "Two words.", heading: false)])
        n.play(5, from: 3)                                  // 5 is not a paragraph that can be read, so the next one is, from its start
        XCTAssertTrue(n.on); XCTAssertEqual(n.index, 1); XCTAssertEqual(n.at, 0)
        n.play(4, from: 0)
        for _ in 0..<150 where n.on { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertFalse(n.on)
        let h = said.filter { $0.contains("heard") }
        XCTAssertTrue(h.first?.contains("heard(4,0") == true, "\(said)")
        XCTAssertTrue(h.contains { $0.contains("heard(6,4,") }, "\(h)")
        n.pause()
    }

    func testSampleStopsTheReadingAndKeepsThePlaceAndTheChoice() async throws {
        setenv("READER_QUIET", "1", 1)
        let n = Narrator(); var last = ""
        n.tell = { if $0.contains("state(") { last = $0 } }
        n.load(book: "b", title: "T", items: [.init(i: 1, text: "First one. Then the other one.", heading: false)])
        n.play(1, from: 11)
        let other = await Task.detached { Narrator.voices(for: "en").last!.identifier }.value
        for _ in 0..<50 where !last.contains(other) { try await Task.sleep(for: .milliseconds(100)) }
        // The system answers a voice list request during this announcement only if the main thread is free.
        for _ in 0..<3 { NotificationCenter.default.post(name: AVSpeechSynthesizer.availableVoicesDidChangeNotification, object: nil) }
        n.set(voice: other, rate: nil); n.sample("Hello.")
        XCTAssertFalse(n.on); XCTAssertEqual(n.at, 11); XCTAssertTrue(last.contains(other))
        n.resume(); XCTAssertTrue(n.on); XCTAssertEqual(n.at, 11)
        n.stop(); UserDefaults.standard.removeObject(forKey: "voice.en")
    }
}
