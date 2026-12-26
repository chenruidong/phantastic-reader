#if os(macOS)
import Foundation
import ServiceManagement

/// Keeps the helper running when it came inside this app. macOS starts it at login, so other devices can read while the app is closed.
/// A helper that already answers is used as it is, whoever started it.
@MainActor
enum HelperService {
    enum Trouble { case off, taken, noNode, silent }

    private static let plist = (Bundle.main.bundleIdentifier ?? "") + ".helper.plist"
    /// False for an app built from source, whose helper is run separately.
    static var included: Bool { FileManager.default.fileExists(atPath: Bundle.main.bundleURL.appending(path: "Contents/Library/LaunchAgents/" + plist).path) }

    /// macOS starts the helper as this app with --helper, so that it is known by the app's name and signature. It then turns into the helper.
    nonisolated static func becomeIfAsked() {
        guard CommandLine.arguments.contains("--helper") else { return }
        let script = Bundle.main.bundleURL.appending(path: "Contents/Resources/helper/start.sh").path
        var arguments: [UnsafeMutablePointer<CChar>?] = [strdup(script), nil]
        execv(script, &arguments)
        exit(1)
    }

    /// Returns once the helper answers, or with the reason it can't.
    static func start(_ base: URL) async -> Trouble? {
        switch await who(base) { case .reader: return nil; case .other: return .taken; case .nobody: break }
        let service = SMAppService.agent(plistName: plist)
        if service.status != .enabled { try? service.register() }
        for second in 0..<45 {
            if service.status == .requiresApproval { return .off }
            switch await who(base) { case .reader: return nil; case .other: return .taken; case .nobody: break }
            if second == 15 {       // macOS may remember an earlier copy of the app that is gone
                try? await service.unregister(); try? await Task.sleep(for: .seconds(1)); try? service.register()
            }
            try? await Task.sleep(for: .seconds(1))
        }
        return ["/opt/homebrew/bin/node", "/usr/local/bin/node"].contains { FileManager.default.fileExists(atPath: $0) } ? .silent : .noNode
    }

    static func openLoginItems() { SMAppService.openSystemSettingsLoginItems() }

    private enum Who { case reader, other, nobody }
    private static func who(_ base: URL) async -> Who {
        func ask(_ path: String) async -> (Int, [String: Any])? {
            let q = URLRequest(url: base.appending(path: path), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12)
            guard let (d, r) = try? await URLSession.shared.data(for: q), let h = r as? HTTPURLResponse else { return nil }
            return (h.statusCode, (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] ?? [:])
        }
        guard let (_, about) = await ask("api/about") else { return .nobody }
        if about["app"] as? String == "Phantastic" { return .reader }
        guard let (status, tools) = await ask("api/engines") else { return .nobody }        // a helper from before /api/about
        return status == 200 && tools["claude"] is String && tools["codex"] is String ? .reader : .other
    }
}
#endif
