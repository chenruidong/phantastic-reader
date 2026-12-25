import SwiftUI
import WebKit

@main
struct ReaderApp: App {
    @StateObject private var model = ReaderModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        #if os(macOS)
        Window("Phantastic", id: "main") { content.frame(minWidth: 420, minHeight: 480) }
            .defaultSize(width: 1280, height: 880)
            .commands { menus }
        #else
        WindowGroup { content }.commands { menus }
        #endif
    }

    private var content: some View {
        ZStack {
            WebView(web: model.web).ignoresSafeArea()
            if model.unreachable { Unreachable { model.load() } }
        }
        .onOpenURL { model.open($0) }
        #if os(macOS)
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didResignActiveNotification)) { _ in model.left() }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in model.returned() }
        #else
        .onChange(of: phase) { _, now in if now == .background { model.left() } else if now == .active { model.returned() } }
        #endif
    }

    @CommandsBuilder private var menus: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("Open Book…") { model.run("readerApp.openBook()") }.keyboardShortcut("o")
            Button("Draw from a Page") { model.run("location.hash = '#page'") }.keyboardShortcut("d", modifiers: [.command, .shift])
        }
        CommandMenu("Reading") {
            Button("Your Books") { model.run("readerApp.books()") }.keyboardShortcut("b", modifiers: [.command, .shift])
            Divider()
            Button("Previous Chapter") { model.run("readerApp.chapter(-1)") }.keyboardShortcut("[")
            Button("Next Chapter") { model.run("readerApp.chapter(1)") }.keyboardShortcut("]")
            Divider()
            Button("Read Aloud or Pause") { model.run("readerApp.voice?.toggle()") }.keyboardShortcut("l", modifiers: [.command, .shift])
            Button("Voice…") { model.run("readerApp.voice?.choose()") }
            Button("Picture Full Size") { model.run("readerApp.picture()") }.keyboardShortcut("p", modifiers: [.command, .shift])
            Button("Bigger Text") { model.run("readerApp.size(1)") }.keyboardShortcut("+")
            Button("Smaller Text") { model.run("readerApp.size(-1)") }.keyboardShortcut("-")
            Divider()
            Button("Reload") { model.load() }.keyboardShortcut("r")
        }
    }
}

struct Unreachable: View {
    let again: () -> Void
    @Environment(\.openURL) private var openURL
    var body: some View {
        ContentUnavailableView {
            Label("Your Mac can’t be reached", systemImage: "desktopcomputer.trianglebadge.exclamationmark")
        } description: {
            Text("Your books and pictures are kept on your Mac. Check that Tailscale is on here and that the Mac is awake. After the first visit, your books also open without it.")
        } actions: {
            Button("Try again", action: again).buttonStyle(.borderedProminent)
            Button("Open Tailscale") { openURL(URL(string: "tailscale://")!) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(.background)
    }
}

#if os(macOS)
struct WebView: NSViewRepresentable {
    let web: WKWebView
    func makeNSView(context: Context) -> WKWebView { web }
    func updateNSView(_ v: WKWebView, context: Context) {}
}
#else
struct WebView: UIViewRepresentable {
    let web: WKWebView
    func makeUIView(context: Context) -> WKWebView { web }
    func updateUIView(_ v: WKWebView, context: Context) {}
}
#endif
