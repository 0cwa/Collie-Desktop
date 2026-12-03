// SPDX-License-Identifier: AGPL-3.0-only
// Enumerate macOS share services for two synthetic local images.
import AppKit
import Foundation

@MainActor
func probe() throws {
    let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    _ = NSApplication.shared
    let image = NSImage(size: NSSize(width: 12, height: 12), flipped: false) { rect in
        NSColor.systemBlue.setFill()
        NSBezierPath(rect: rect).fill()
        return true
    }
    guard let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
          let png = bitmap.representation(using: .png, properties: [:]),
          let jpeg = bitmap.representation(using: .jpeg, properties: [:]) else {
        throw CocoaError(.fileWriteUnknown)
    }

    let first = directory.appendingPathComponent("first.png")
    let second = directory.appendingPathComponent("second.jpg")
    try png.write(to: first)
    try jpeg.write(to: second)
    let items = [first, second]
    print("System:", ProcessInfo.processInfo.operatingSystemVersionString)
    print("Photos installed:", NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.Photos") != nil)
    for service in NSSharingService.sharingServices(forItems: items) {
        print("Share service:", service.title)
    }
    let photos = NSSharingService(named: .addToIPhoto)
    print("Local Photos service accepts both images:", photos?.canPerform(withItems: items) ?? false)
}

try MainActor.assumeIsolated {
    try probe()
}
