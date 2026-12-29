import CryptoKit
import Foundation

/// Copies of what the Mac sent, so books can be read when it can't be reached.
struct DiskCache: Sendable {
    struct Entry: Codable { var type: String; var policy: String? }
    let root: URL

    init(root: URL? = nil) {
        var dir = root ?? URL.applicationSupportDirectory.appending(path: "Copies", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: dir.appending(path: "pics"), withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? dir.setResourceValues(values)
        self.root = dir
    }

    private func file(_ key: String) -> URL {
        let hash = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
        return root.appending(path: hash)
    }

    func has(_ key: String) -> Bool { FileManager.default.fileExists(atPath: file(key).path) }
    func date(_ key: String) -> Date? { (try? FileManager.default.attributesOfItem(atPath: file(key).path))?[.modificationDate] as? Date }

    func get(_ key: String) -> (Entry, Data)? {
        let f = file(key)
        guard let meta = try? Data(contentsOf: f.appendingPathExtension("meta")),
              let entry = try? JSONDecoder().decode(Entry.self, from: meta),
              let data = try? Data(contentsOf: f) else { return nil }
        return (entry, data)
    }

    func put(_ key: String, _ entry: Entry, _ data: Data) {
        let f = file(key)
        try? data.write(to: f, options: .atomic)
        try? JSONEncoder().encode(entry).write(to: f.appendingPathExtension("meta"), options: .atomic)
    }

    func remove(_ key: String) {
        let f = file(key)
        try? FileManager.default.removeItem(at: f)
        try? FileManager.default.removeItem(at: f.appendingPathExtension("meta"))
    }

    // Pictures never change once made, so they are kept under their own names.
    private func picture(_ name: String) -> URL { root.appending(path: "pics").appending(path: name) }
    func hasPicture(_ name: String) -> Bool { FileManager.default.fileExists(atPath: picture(name).path) }
    func getPicture(_ name: String) -> Data? { try? Data(contentsOf: picture(name)) }
    func putPicture(_ name: String, _ data: Data) { try? data.write(to: picture(name), options: .atomic) }
    func removePicture(_ name: String) { try? FileManager.default.removeItem(at: picture(name)) }
    func pictures() -> [String] { (try? FileManager.default.contentsOfDirectory(atPath: root.appending(path: "pics").path)) ?? [] }
}
