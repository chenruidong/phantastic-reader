import AVFoundation
import MediaPlayer
import NaturalLanguage
import SwiftUI
import WebKit

/// Reads the open book aloud with the voices already on the device, and tells the page which words are being said.
///
/// The page hands over the book's paragraphs once. From then on this class keeps the place by itself, so the voice
/// goes on when the screen is locked and the page is asleep.
@MainActor
final class Narrator: NSObject {
    struct Item { let i: Int; let text: NSString; let heading: Bool }
    var tell: (String) -> Void = { _ in }              // runs a line of script in the page

    private(set) var on = false
    private(set) var index = 0, at = 0                 // which item, and how far into it the voice has come
    private var items: [Item] = [], book = "", title = "", tongue = "en", voices: [AVSpeechSynthesisVoice] = []
    private var synth = AVSpeechSynthesizer(), trial = AVSpeechSynthesizer()
    private var saying: AVSpeechUtterance?, base = 0, started = false, tries = 0
    private var asleep = false, cut = false, controls = false, ready = false, asked = 0
    private let keep = UserDefaults.standard

    override init() {
        super.init()
        synth.delegate = self
        let n = NotificationCenter.default
        n.addObserver(forName: AVSpeechSynthesizer.availableVoicesDidChangeNotification, object: nil, queue: .main) { [weak self] _ in MainActor.assumeIsolated { self?.look() } }
        #if os(iOS)
        n.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] x in
            let began = x.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue
            let again = AVAudioSession.InterruptionOptions(rawValue: x.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0).contains(.shouldResume)
            MainActor.assumeIsolated { self?.interrupted(began, again) }
        }
        n.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] x in      // headphones taken out
            guard x.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
            MainActor.assumeIsolated { self?.pause() }
        }
        #endif
    }

    // MARK: what the page asks for

    func load(book: String, title: String, items: [Item]) {
        if book != self.book { stop() }
        self.book = book; self.title = title; self.items = items
        let sample = items.dropFirst(items.count / 3).prefix(40).map { $0.text as String }.joined(separator: " ")
        let two = String(Self.language(of: sample).prefix(2))
        if two != tongue { tongue = two; voices = []; ready = false }
        report(); look()
    }

    /// Finds the voices on the device; some may have been added or removed in Settings. The system can take its time to
    /// answer, and never answers the main thread while it is announcing a change, so the asking is done elsewhere.
    func look() {
        guard !items.isEmpty else { return }
        asked += 1
        let n = asked, two = tongue
        Task.detached(priority: .userInitiated) { [weak self] in
            let now = Self.voices(for: two)
            await self?.found(now, n)
        }
        guard !ready else { return }
        Task { [weak self] in                              // no answer: begin with the system's own voice
            try? await Task.sleep(for: .seconds(3))
            if let self, n == asked, !ready { ready = true; if on, saying == nil { say() } }
        }
    }

    private func found(_ now: [AVSpeechSynthesisVoice], _ n: Int) {
        guard n == asked else { return }
        let new = now.map(\.identifier) != voices.map(\.identifier), first = !ready
        voices = now; ready = true
        if new { report() }
        if first, on, saying == nil { say() }
    }

    /// Says a few of the book's words in the chosen voice. Reading stops first.
    func sample(_ text: String) {
        pause(); quiet()
        guard !text.isEmpty else { return }
        openAudio(); trial.speak(utterance(text))
    }
    func quiet() { if trial.isSpeaking { trial.stopSpeaking(at: .immediate) } }

    func play(_ i: Int, from offset: Int) {
        guard let n = items.firstIndex(where: { $0.i >= i }) else { return }
        index = n; at = items[n].i == i ? min(max(0, offset), items[n].text.length) : 0
        begin()
    }

    /// Goes on from the start of the sentence that was cut short.
    func resume() {
        guard !on, items.indices.contains(index) else { return }
        at = Self.sentenceStart(items[index].text, at); begin()
    }

    func pause() {
        cut = false
        guard on else { return }
        on = false; saying = nil; synth.stopSpeaking(at: .immediate); changed()
    }

    func toggle() { on ? pause() : resume() }

    func skip(_ n: Int) {
        guard !items.isEmpty else { return }
        index = min(max(0, index + n), items.count - 1); at = 0; begin()
    }

    /// The book was closed.
    func stop() {
        pause(); items = []; book = ""; index = 0; at = 0
        keep.removeObject(forKey: "voicePlace")
        if controls { MPNowPlayingInfoCenter.default().nowPlayingInfo = nil }
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        #endif
    }

    func set(voice: String?, rate: Float?) {
        if let voice { keep.set(voice, forKey: "voice." + tongue) }
        if let rate { keep.set(min(max(rate, 0.3), 0.7), forKey: "voiceRate") }
        if on { at = Self.sentenceStart(items[index].text, at); begin() }
        report()
    }

    // MARK: speaking

    private func openAudio() {
        #if os(iOS)
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playback, mode: .spokenAudio); try? s.setActive(true)
        #endif
    }

    // Always by its own identifier: since iOS 26, asking for a language no longer gives the voice chosen in Settings.
    private func utterance(_ text: String) -> AVSpeechUtterance {
        let u = AVSpeechUtterance(string: text)
        u.voice = voice; u.rate = rate
        #if DEBUG
        if ProcessInfo.processInfo.environment["READER_QUIET"]?.isEmpty == false { u.volume = 0 }
        #endif
        return u
    }

    private func begin() {
        quiet(); openAudio(); takeControls()
        on = true; tries = 0; say(); changed()
    }

    private func say() {
        saying = nil
        guard ready else { return }                        // goes on when the voices are known
        if synth.isSpeaking { synth.stopSpeaking(at: .immediate) }
        guard items.indices.contains(index) else { index = max(0, items.count - 1); on = false; changed(); return }
        let item = items[index]
        if at >= item.text.length { at = 0; index += 1; say(); return }
        base = at
        let u = utterance(item.text.substring(from: base))
        u.preUtteranceDelay = item.heading && base == 0 ? 0.5 : 0
        u.postUtteranceDelay = item.heading ? 0.6 : 0.15
        saying = u; started = false; synth.speak(u)
        // Now and then the system takes an utterance and never says it. A new synthesizer gets it going again.
        Task { [weak self, weak u] in
            try? await Task.sleep(for: .seconds(6))
            guard let self, let u, u === saying, !started else { return }
            tries += 1
            if tries > 2 { pause(); tell("readerApp.voice?.failed()"); return }
            synth.delegate = nil; synth = AVSpeechSynthesizer(); synth.delegate = self; say()
        }
    }

    private var rate: Float { keep.object(forKey: "voiceRate") as? Float ?? AVSpeechUtteranceDefaultSpeechRate }
    private var voice: AVSpeechSynthesisVoice? {
        let chosen = keep.string(forKey: "voice." + tongue)
        return voices.first { $0.identifier == chosen } ?? voices.first
    }

    fileprivate func heard(_ u: AVSpeechUtterance, _ r: NSRange) {
        guard u === saying, on else { return }
        if !started { started = true; tries = 0 }
        at = base + r.location
        if !asleep { tell("readerApp.voice?.heard(\(items[index].i),\(at),\(r.length))") }
    }

    fileprivate func finished(_ u: AVSpeechUtterance) {
        guard u === saying, on else { return }
        index += 1; at = 0
        if asleep, items.indices.contains(index) { keep.set(["book": book, "i": items[index].i], forKey: "voicePlace") }
        say()
        if on, items[index].heading { nowPlaying() }
    }

    private func interrupted(_ began: Bool, _ again: Bool) {
        if began { let was = on; pause(); cut = was } else if cut { cut = false; if again { resume() } }
    }

    // MARK: telling the page and the lock screen

    private func changed() {
        #if os(iOS)
        UIApplication.shared.isIdleTimerDisabled = on      // the screen stays lit while it is being read along with
        #endif
        nowPlaying(); report()
    }

    private func report(back: Bool = false) {
        guard !asleep else { return }
        var s: [String: Any] = ["on": on, "book": book, "rate": rate, "back": back, "voice": voice?.identifier ?? "",
                                "voices": voices.map { ["id": $0.identifier, "name": Self.name($0), "place": Self.place($0), "fine": $0.quality == .premium ? "Premium" : $0.quality == .enhanced ? "Enhanced" : ""] }]
        if items.indices.contains(index) { s["i"] = items[index].i; s["at"] = at }
        guard let j = try? JSONSerialization.data(withJSONObject: s) else { return }
        tell("readerApp.voice?.state(\(String(decoding: j, as: UTF8.self)))")
    }

    /// The page was loaded, perhaps again while the voice was going.
    func hello(book: String) {
        if !items.isEmpty, book == self.book { if !asleep { report(back: true); keep.removeObject(forKey: "voicePlace") }; return }
        if !items.isEmpty { stop() }
        guard let p = keep.dictionary(forKey: "voicePlace") else { return }
        keep.removeObject(forKey: "voicePlace")
        if p["book"] as? String == book, let i = p["i"] as? Int { tell("readerApp.voice?.at(\(i))") }      // listened on with the screen off, then closed
    }

    func sleep() { asleep = true; if on { keep.set(["book": book, "i": items[index].i], forKey: "voicePlace") } }
    func wake() {
        guard asleep else { return }
        asleep = false; look()
        guard keep.dictionary(forKey: "voicePlace") != nil else { report(); return }
        keep.removeObject(forKey: "voicePlace"); report(back: true)
    }

    private func nowPlaying() {
        guard controls, !items.isEmpty else { return }
        let c = MPNowPlayingInfoCenter.default(), chapter = items[...min(index, items.count - 1)].last { $0.heading }
        c.nowPlayingInfo = [MPMediaItemPropertyTitle: chapter.map { $0.text as String } ?? title, MPMediaItemPropertyArtist: title, MPNowPlayingInfoPropertyPlaybackRate: on ? 1.0 : 0.0]
        c.playbackState = on ? .playing : .paused
    }

    /// Lock screen, headphones and media keys.
    private func takeControls() {
        guard !controls else { return }
        controls = true
        let c = MPRemoteCommandCenter.shared()
        func on(_ k: MPRemoteCommand, _ act: @escaping @MainActor (Narrator) -> Void) {
            k.addTarget { [weak self] _ in DispatchQueue.main.async { if let self { act(self) } }; return .success }
        }
        on(c.playCommand) { $0.resume() }; on(c.pauseCommand) { $0.pause() }; on(c.togglePlayPauseCommand) { $0.toggle() }
        on(c.nextTrackCommand) { $0.skip(1) }; on(c.previousTrackCommand) { $0.skip(-1) }
    }

    // MARK: voices and sentences

    static func language(of text: String) -> String {
        NLLanguageRecognizer.dominantLanguage(for: text)?.rawValue ?? "en"
    }

    /// Voices for a language, best first: the finest quality on the device, then the reader's own region.
    nonisolated static func voices(for language: String) -> [AVSpeechSynthesisVoice] {
        let two = String(language.prefix(2)), home = Locale.current.region?.identifier ?? "US", usual = AVSpeechSynthesisVoice(language: "\(two)-\(home)")?.identifier
        func rank(_ v: AVSpeechSynthesisVoice) -> (Int, Int, Int) { (-v.quality.rawValue, v.language.hasSuffix(home) ? 0 : 1, v.identifier == usual ? 0 : 1) }
        return AVSpeechSynthesisVoice.speechVoices()
            .filter { $0.language.hasPrefix(two) && !$0.voiceTraits.contains(.isNoveltyVoice) && !$0.identifier.contains("eloquence") && !$0.identifier.contains("speech.synthesis.voice") }
            .sorted { let a = rank($0), b = rank($1); return a == b ? $0.name < $1.name : a < b }
    }

    static func name(_ v: AVSpeechSynthesisVoice) -> String { v.name.replacing(/\s*\((Premium|Enhanced)\)/, with: "") }
    static func place(_ v: AVSpeechSynthesisVoice) -> String { Locale.current.localizedString(forRegionCode: String(v.language.suffix(2))) ?? v.language }

    static func sentenceStart(_ text: NSString, _ at: Int) -> Int {
        var start = 0
        text.enumerateSubstrings(in: NSRange(location: 0, length: text.length), options: [.bySentences, .substringNotRequired]) { _, r, _, stop in
            if r.location <= at { start = r.location } else { stop.pointee = true }
        }
        return start
    }
}

extension Narrator: AVSpeechSynthesizerDelegate {
    // These can arrive on another thread. The main queue keeps them in order.
    private nonisolated func pass(_ u: AVSpeechUtterance, _ act: @escaping @MainActor (Narrator, AVSpeechUtterance) -> Void) {
        nonisolated(unsafe) let u = u
        DispatchQueue.main.async { act(self, u) }
    }
    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didStart u: AVSpeechUtterance) { pass(u) { $0.heard($1, NSRange(location: 0, length: 0)) } }
    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, willSpeakRangeOfSpeechString r: NSRange, utterance u: AVSpeechUtterance) { pass(u) { $0.heard($1, r) } }
    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) { pass(u) { $0.finished($1) } }
}

extension Narrator: WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let m = message.body as? [String: Any], let what = m["do"] as? String else { return }
        switch what {
        case "hello": hello(book: m["book"] as? String ?? "")
        case "load":
            let l = (m["items"] as? [[Any]] ?? []).compactMap { x -> Item? in
                guard x.count == 3, let i = x[0] as? Int, let t = x[1] as? String else { return nil }
                return Item(i: i, text: t as NSString, heading: x[2] as? Bool ?? false)
            }
            load(book: m["book"] as? String ?? "", title: m["title"] as? String ?? "", items: l)
        case "play": play(m["i"] as? Int ?? 0, from: m["at"] as? Int ?? 0)
        case "resume": resume()
        case "pause": pause()
        case "stop": stop()
        case "sample": sample(m["text"] as? String ?? "")
        case "quiet": quiet()
        case "look": look()
        case "set": set(voice: m["voice"] as? String, rate: (m["rate"] as? NSNumber)?.floatValue)
        default: break
        }
    }
}
