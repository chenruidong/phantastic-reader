import CryptoKit
import Foundation

/// Where the reader's helper is: on this Mac, unless the app was built with an address or was given one in its settings.
enum Address {
    static let here = URL(string: "http://127.0.0.1:8893")!
    private static let key = "address"

    /// The address this app was built with, `HELPER_HOST` in local.xcconfig.
    static var builtIn: URL? { (Bundle.main.object(forInfoDictionaryKey: "HelperHost") as? String).flatMap(read) }
    static var usual: URL? {
        #if os(macOS)
        builtIn ?? here
        #else
        builtIn
        #endif
    }
    static var current: URL? { UserDefaults.standard.string(forKey: key).flatMap(read) ?? usual }

    static func save(_ url: URL?) {
        if let url, url != usual { UserDefaults.standard.set(url.absoluteString, forKey: key) } else { UserDefaults.standard.removeObject(forKey: key) }
    }

    /// Reads what someone typed, such as mac.example.ts.net:10000. Only this computer may be asked without https.
    static func read(_ text: String) -> URL? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, !t.contains(where: \.isWhitespace) else { return nil }
        let bare = t.replacing(/^https?:\/\//.ignoresCase(), with: "").prefix { !"/?#".contains($0) }
        guard !bare.contains("@"), var c = URLComponents(string: "https://" + bare), let host = c.host, !host.isEmpty else { return nil }
        if isHere(host) { c.scheme = "http"; if c.port == nil { c.port = here.port } } else if !host.contains(".") { return nil }
        c.path = ""
        return c.url
    }

    static func isHere(_ host: String?) -> Bool { ["127.0.0.1", "localhost"].contains(host?.lowercased()) }

    /// Each library has its own saved copies, so looking at another one never clears those of the first.
    static func copies(_ url: URL?) -> URL {
        // Without the sandbox that folder is shared by every app, so this one has its own place in it.
        let support = URL.applicationSupportDirectory
        #if os(macOS)
        let ours = ProcessInfo.processInfo.environment["APP_SANDBOX_CONTAINER_ID"] != nil
        #else
        let ours = true
        #endif
        let folder = ours ? support : support.appending(path: "Phantastic", directoryHint: .isDirectory)
        guard let url, url != usual else { return folder.appending(path: "Copies", directoryHint: .isDirectory) }
        let mark = SHA256.hash(data: Data(url.absoluteString.utf8)).prefix(6).map { String(format: "%02x", $0) }.joined()
        return folder.appending(path: "Copies-" + mark, directoryHint: .isDirectory)
    }
}
