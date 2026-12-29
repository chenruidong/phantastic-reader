import SwiftUI

/// Shown in place of the reader when it can't be: what is wrong, in plain words, and what to do about it.
struct Screens: View {
    @ObservedObject var model: ReaderModel
    @State private var asking = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        Group {
            switch model.screen {
            case .reading: EmptyView()
            case .starting: ProgressView("Getting your books ready…")
            case .noAddress:
                plain("Where are your books?", "books.vertical", "Your books and pictures are kept on a Mac that runs Phantastic. Give its address, and this app shows them here.") {
                    Button("Enter the address") { asking = true }.buttonStyle(.borderedProminent)
                }
            case .unreachable:
                plain("Your Mac can’t be reached", "desktopcomputer.trianglebadge.exclamationmark", "Your books and pictures are kept on your Mac. Check that Tailscale is on here and that the Mac is awake. After the first visit, your books also open without it.") {
                    Button("Try again") { model.load() }.buttonStyle(.borderedProminent)
                    Button("Open Tailscale") { openURL(URL(string: "tailscale://")!) }
                    Button("Change the address…") { asking = true }
                }
            #if os(macOS)
            case .trouble(let t): trouble(t)
            #endif
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(.background)
        .sheet(isPresented: $asking) { AddressForm(model: model).padding() }
    }

    private func plain(_ title: String, _ icon: String, _ text: String, @ViewBuilder _ actions: () -> some View) -> some View {
        ContentUnavailableView { Label(title, systemImage: icon) } description: { Text(text).textSelection(.enabled) } actions: { actions() }
    }

    #if os(macOS)
    @ViewBuilder private func trouble(_ t: HelperService.Trouble) -> some View {
        switch t {
        case .off:
            plain("Phantastic is turned off in the background", "switch.2", "A small part of Phantastic keeps your books and draws the pictures. macOS has it turned off. In System Settings, under General, Login Items & Extensions, turn on Phantastic, then come back here.") {
                Button("Open System Settings") { HelperService.openLoginItems() }.buttonStyle(.borderedProminent)
                Button("Try again") { model.load() }
            }
        case .noNode:
            plain("Node.js is missing", "shippingbox", "Phantastic needs Node.js, a free program, to keep your books and draw. In the Terminal app, enter this, and try again when it is done:\n\nbrew install node") {
                Button("Try again") { model.load() }.buttonStyle(.borderedProminent)
            }
        case .taken:
            plain("Another program is in the way", "exclamationmark.triangle", "Phantastic talks to its own background part at \(Address.current?.absoluteString ?? ""), and another program is using that place. Quit that program and try again. To use a different one, see “Settings” in the README.") {
                Button("Try again") { model.load() }.buttonStyle(.borderedProminent)
            }
        case .silent:
            plain("Your books could not be opened", "exclamationmark.triangle", "The part of Phantastic that keeps your books did not start. Your books are safe. What went wrong is written in this file:\n\n~/Library/Logs/Phantastic/helper.log") {
                Button("Try again") { model.load() }.buttonStyle(.borderedProminent)
            }
        }
    }
    #endif
}

/// The address of the Mac that keeps the library. In the Mac app's settings, and on the screens above.
struct AddressForm: View {
    @ObservedObject var model: ReaderModel
    @State private var text = ""
    @State private var wrong = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Where your books are kept").font(.headline)
            #if os(macOS)
            Text("Leave this empty to keep them on this Mac. To read the books kept on another Mac of yours, enter its Tailscale address.").fixedSize(horizontal: false, vertical: true)
            #else
            Text(Address.usual == nil
                 ? "Optional. Enter the Tailscale address of the Mac that runs Phantastic for drawing, reading assistant, and syncing. Leave empty to read on this device only."
                 : "Enter the Tailscale address of the Mac that runs Phantastic for drawing, reading assistant, and syncing. Leave empty to use the built-in address.")
                .fixedSize(horizontal: false, vertical: true)
            #endif
            TextField("Address", text: $text, prompt: Text(verbatim: "mac.example.ts.net:10000")).textFieldStyle(.roundedBorder).autocorrectionDisabled().onSubmit(save)
            #if os(iOS)
                .textInputAutocapitalization(.never).keyboardType(.URL)
            #endif
            if wrong { Text("That does not look like an address.").foregroundStyle(.red) }
            HStack { Spacer(); Button("Cancel", role: .cancel) { dismiss() }; Button("Use it", action: save).buttonStyle(.borderedProminent) }
        }
        .frame(maxWidth: 440)
        .onAppear { text = Address.current == Address.usual ? "" : Address.current?.absoluteString ?? "" }
    }

    private func save() {
        let empty = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, url = Address.read(text)
        wrong = !empty && url == nil
        guard !wrong else { return }
        model.move(to: empty ? nil : url); dismiss()
    }
}
