// Draws the app icons and the page's icons from logo/phantastic-logo.svg. Run in apps/: swift tools/make_icons.swift
// The Mac icon gets the usual margin and round corners; iPhone and iPad round the full square themselves.
import AppKit
guard let logo = NSImage(contentsOfFile: "../logo/phantastic-logo.svg") else { fatalError("logo not found") }
func draw(_ size: Int, mac: Bool = false, to path: String) {
    let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                        bitmapInfo: mac ? CGImageAlphaInfo.premultipliedLast.rawValue : CGImageAlphaInfo.noneSkipLast.rawValue)!
    let s = CGFloat(size), box = mac ? CGRect(x: s * 50 / 512, y: s * 50 / 512, width: s * 412 / 512, height: s * 412 / 512) : CGRect(x: 0, y: 0, width: s, height: s)
    if mac { let r = box.width * 115 / 512; ctx.addPath(CGPath(roundedRect: box, cornerWidth: r, cornerHeight: r, transform: nil)); ctx.clip() }
    ctx.interpolationQuality = .high
    NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
    logo.draw(in: box, from: .zero, operation: .sourceOver, fraction: 1); NSGraphicsContext.restoreGraphicsState()
    try! NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}
let dir = "App/Assets.xcassets/AppIcon.appiconset/"
draw(1024, to: dir + "ios-1024.png")
for n in [16, 32, 64, 128, 256, 512, 1024] { draw(n, mac: true, to: dir + "mac-\(n).png") }
for n in [180, 512] { draw(n, to: "../helper/site/icon-\(n).png") }
