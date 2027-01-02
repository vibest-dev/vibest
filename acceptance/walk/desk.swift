import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let args = Array(CommandLine.arguments.dropFirst())

func fail(_ message: String) -> Never {
  fputs("desk: \(message)\n", stderr)
  exit(1)
}

func jsonPrint(_ value: Any) {
  let data = try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
  print(String(data: data, encoding: .utf8)!)
}

func savePNG(_ image: CGImage, to path: String) {
  let url = URL(fileURLWithPath: path)
  try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
  guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
    fail("cannot create png destination at \(path)")
  }
  CGImageDestinationAddImage(dest, image, nil)
  if !CGImageDestinationFinalize(dest) {
    fail("failed to write png at \(path)")
  }
}

func loadPNG(_ path: String) -> CGImage {
  let url = URL(fileURLWithPath: path)
  guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
    let img = CGImageSourceCreateImageAtIndex(src, 0, nil)
  else {
    fail("cannot read image at \(path)")
  }
  return img
}

func drawRadial(
  _ ctx: CGContext,
  colorSpace: CGColorSpace,
  w: Double,
  h: Double,
  xFrac: Double,
  yTopFrac: Double,
  radiusFrac: Double,
  stops: [(Double, Double, Double, Double, Double)]
) {
  let center = CGPoint(x: w * xFrac, y: h * (1.0 - yTopFrac))
  let radius = max(w, h) * radiusFrac
  var components: [CGFloat] = []
  var locations: [CGFloat] = []
  for (r, g, b, a, loc) in stops {
    components.append(contentsOf: [CGFloat(r), CGFloat(g), CGFloat(b), CGFloat(a)])
    locations.append(CGFloat(loc))
  }
  guard let grad = CGGradient(colorSpace: colorSpace, colorComponents: components, locations: locations, count: stops.count) else {
    fail("failed to build radial gradient")
  }
  ctx.drawRadialGradient(
    grad,
    startCenter: center,
    startRadius: 0,
    endCenter: center,
    endRadius: CGFloat(radius),
    options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
  )
}

func makeWallpaper(path: String, w: Int, h: Int, bright: Bool) {
  let cs = CGColorSpace(name: CGColorSpace.sRGB)!
  guard let ctx = CGContext(
    data: nil,
    width: w,
    height: h,
    bitsPerComponent: 8,
    bytesPerRow: 0,
    space: cs,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
  ) else {
    fail("cannot create bitmap context")
  }
  let wd = Double(w)
  let hd = Double(h)

  if bright {
    ctx.setFillColor(red: 0.968, green: 0.966, blue: 0.955, alpha: 1.0)
    ctx.fill(CGRect(x: 0, y: 0, width: wd, height: hd))
    drawRadial(
      ctx, colorSpace: cs, w: wd, h: hd, xFrac: 0.14, yTopFrac: 0.24, radiusFrac: 0.36,
      stops: [
        (0.996, 0.898, 0.455, 0.95, 0.0),
        (0.996, 0.933, 0.620, 0.55, 0.45),
        (0.996, 0.950, 0.780, 0.0, 1.0),
      ]
    )
    drawRadial(
      ctx, colorSpace: cs, w: wd, h: hd, xFrac: 0.18, yTopFrac: 0.76, radiusFrac: 0.34,
      stops: [
        (0.992, 0.875, 0.380, 0.90, 0.0),
        (0.996, 0.925, 0.600, 0.45, 0.50),
        (0.996, 0.960, 0.820, 0.0, 1.0),
      ]
    )
    drawRadial(
      ctx, colorSpace: cs, w: wd, h: hd, xFrac: 0.88, yTopFrac: 0.32, radiusFrac: 0.38,
      stops: [
        (0.996, 0.910, 0.520, 0.85, 0.0),
        (0.996, 0.950, 0.740, 0.35, 0.55),
        (0.996, 0.968, 0.955, 0.0, 1.0),
      ]
    )
    drawRadial(
      ctx, colorSpace: cs, w: wd, h: hd, xFrac: 0.52, yTopFrac: 0.50, radiusFrac: 0.45,
      stops: [
        (0.992, 0.992, 0.988, 0.80, 0.0),
        (0.985, 0.985, 0.978, 0.0, 1.0),
      ]
    )
  } else {
    ctx.setFillColor(red: 0.082, green: 0.078, blue: 0.118, alpha: 1.0)
    ctx.fill(CGRect(x: 0, y: 0, width: wd, height: hd))
    // Upper-left warm orange glow behind upper sidebar and margin
    drawRadial(
      ctx, colorSpace: cs, w: wd, h: hd, xFrac: 0.14, yTopFrac: 0.18, radiusFrac: 0.38,
      stops: [
        (0.920, 0.455, 0.165, 0.96, 0.0),
        (0.760, 0.320, 0.140, 0.58, 0.42),
        (0.320, 0.140, 0.120, 0.0, 1.0),
      ]
    )
    // Mid-left rich plum glow behind middle sidebar rows (including chosen row)
    drawRadial(
      ctx, colorSpace: cs, w: wd, h: hd, xFrac: 0.16, yTopFrac: 0.52, radiusFrac: 0.38,
      stops: [
        (0.610, 0.215, 0.545, 0.95, 0.0),
        (0.430, 0.145, 0.410, 0.58, 0.45),
        (0.140, 0.090, 0.200, 0.0, 1.0),
      ]
    )
    // Lower-left luminous teal glow behind lower sidebar and margin
    drawRadial(
      ctx, colorSpace: cs, w: wd, h: hd, xFrac: 0.15, yTopFrac: 0.85, radiusFrac: 0.38,
      stops: [
        (0.115, 0.650, 0.665, 0.95, 0.0),
        (0.085, 0.440, 0.485, 0.55, 0.45),
        (0.060, 0.160, 0.220, 0.0, 1.0),
      ]
    )
    // Complementary glows on the right margin so the whole border around the window feels balanced
    drawRadial(
      ctx, colorSpace: cs, w: wd, h: hd, xFrac: 0.88, yTopFrac: 0.22, radiusFrac: 0.36,
      stops: [
        (0.560, 0.200, 0.490, 0.85, 0.0),
        (0.320, 0.130, 0.320, 0.40, 0.50),
        (0.082, 0.078, 0.118, 0.0, 1.0),
      ]
    )
    drawRadial(
      ctx, colorSpace: cs, w: wd, h: hd, xFrac: 0.90, yTopFrac: 0.78, radiusFrac: 0.38,
      stops: [
        (0.860, 0.410, 0.165, 0.82, 0.0),
        (0.450, 0.210, 0.140, 0.38, 0.50),
        (0.082, 0.078, 0.118, 0.0, 1.0),
      ]
    )
    drawRadial(
      ctx, colorSpace: cs, w: wd, h: hd, xFrac: 0.55, yTopFrac: 0.88, radiusFrac: 0.36,
      stops: [
        (0.105, 0.560, 0.590, 0.75, 0.0),
        (0.082, 0.078, 0.118, 0.0, 1.0),
      ]
    )
  }

  guard let image = ctx.makeImage() else { fail("makeImage failed") }
  savePNG(image, to: path)
}

func rgbaPixels(_ image: CGImage) -> (width: Int, height: Int, bytes: [UInt8]) {
  let w = image.width
  let h = image.height
  let cs = CGColorSpace(name: CGColorSpace.sRGB)!
  var bytes = [UInt8](repeating: 0, count: w * h * 4)
  guard let ctx = CGContext(
    data: &bytes,
    width: w,
    height: h,
    bitsPerComponent: 8,
    bytesPerRow: w * 4,
    space: cs,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
  ) else {
    fail("cannot create sampling context")
  }
  ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
  return (w, h, bytes)
}

func meanRGB(bytes: [UInt8], imgW: Int, imgH: Int, x0: Int, y0: Int, x1: Int, y1: Int) -> [Double] {
  let ax = max(0, min(imgW - 1, x0))
  let bx = max(ax + 1, min(imgW, x1))
  let ay = max(0, min(imgH - 1, y0))
  let by = max(ay + 1, min(imgH, y1))
  var sr = 0.0
  var sg = 0.0
  var sb = 0.0
  var n = 0.0
  for y in ay..<by {
    for x in ax..<bx {
      let i = (y * imgW + x) * 4
      sr += Double(bytes[i])
      sg += Double(bytes[i + 1])
      sb += Double(bytes[i + 2])
      n += 1.0
    }
  }
  if n == 0 { return [0, 0, 0] }
  return [round(sr / n * 10) / 10, round(sg / n * 10) / 10, round(sb / n * 10) / 10]
}

final class BackdropWindow: NSWindow {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
}

switch args.first ?? "" {
case "info":
  let _ = NSApplication.shared
  let mainID = CGMainDisplayID()
  let curMode = CGDisplayCopyDisplayMode(mainID)
  let bounds = CGDisplayBounds(mainID)
  let screen = NSScreen.main ?? NSScreen.screens.first
  let opts = [kCGDisplayShowDuplicateLowResolutionModes as String: kCFBooleanTrue!] as CFDictionary
  let allModes = (CGDisplayCopyAllDisplayModes(mainID, opts) as? [CGDisplayMode] ?? []).map { m in
    [
      "w": m.width,
      "h": m.height,
      "pw": m.pixelWidth,
      "ph": m.pixelHeight,
      "scale": Double(m.pixelWidth) / Double(max(1, m.width)),
    ] as [String: Any]
  }
  let wins = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? [])
    .filter { ($0[kCGWindowLayer as String] as? Int) == 0 }
    .map { w -> [String: Any] in
      let b = w[kCGWindowBounds as String] as? [String: Double] ?? [:]
      return [
        "owner": w[kCGWindowOwnerName as String] as? String ?? "",
        "pid": w[kCGWindowOwnerPID as String] as? Int ?? 0,
        "x": b["X"] ?? 0,
        "y": b["Y"] ?? 0,
        "w": b["Width"] ?? 0,
        "h": b["Height"] ?? 0,
      ]
    }
  let menuBarH = screen.map { Double($0.frame.maxY - $0.visibleFrame.maxY) } ?? 25.0
  let dockBottomH = screen.map { Double($0.visibleFrame.minY - $0.frame.minY) } ?? 0.0
  jsonPrint([
    "screen": [
      "x": Double(bounds.origin.x),
      "y": Double(bounds.origin.y),
      "w": Double(bounds.size.width),
      "h": Double(bounds.size.height),
      "scale": Double(screen?.backingScaleFactor ?? 1.0),
      "pixelW": curMode?.pixelWidth ?? Int(bounds.size.width),
      "pixelH": curMode?.pixelHeight ?? Int(bounds.size.height),
      "visibleW": Double(screen?.visibleFrame.size.width ?? bounds.size.width),
      "visibleH": Double(screen?.visibleFrame.size.height ?? bounds.size.height),
      "menuBarH": menuBarH,
      "dockBottomH": dockBottomH,
    ],
    "reduceTransparency": NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency,
    "desktopImage": screen.flatMap { NSWorkspace.shared.desktopImageURL(for: $0)?.path } ?? "",
    "darkMode": UserDefaults.standard.string(forKey: "AppleInterfaceStyle") ?? "",
    "modes": allModes,
    "windows": wins,
  ])

case "best-mode":
  let mainID = CGMainDisplayID()
  let opts = [kCGDisplayShowDuplicateLowResolutionModes as String: kCFBooleanTrue!] as CFDictionary
  let modes = (CGDisplayCopyAllDisplayModes(mainID, opts) as? [CGDisplayMode]) ?? []
  let cur = CGDisplayCopyDisplayMode(mainID)
  let curScale = cur.map { Double($0.pixelWidth) / Double(max(1, $0.width)) } ?? 1.0
  let curW = cur?.width ?? 0
  let curH = cur?.height ?? 0
  let hidpi = modes.filter { $0.pixelWidth >= $0.width * 2 && $0.width >= 1440 && $0.height >= 900 }
  let target: CGDisplayMode?
  if curScale >= 2.0 && curW >= 1440 && curH >= 900 {
    target = nil
  } else if !hidpi.isEmpty {
    target = hidpi.min { a, b in
      abs(a.width - 1680) + abs(a.height - 1050) < abs(b.width - 1680) + abs(b.height - 1050)
    }
  } else if curW < 1440 || curH < 920 {
    let roomy = modes.filter { $0.width >= 1440 && $0.height >= 920 }
    target = roomy.min { a, b in
      abs(a.width - 1680) + abs(a.height - 1050) < abs(b.width - 1680) + abs(b.height - 1050)
    }
  } else {
    target = nil
  }
  if let chosen = target {
    let err = CGDisplaySetDisplayMode(mainID, chosen, nil)
    jsonPrint([
      "changed": err == .success,
      "error": err.rawValue,
      "w": chosen.width,
      "h": chosen.height,
      "pw": chosen.pixelWidth,
      "ph": chosen.pixelHeight,
    ])
  } else {
    jsonPrint([
      "changed": false,
      "w": curW,
      "h": curH,
      "pw": cur?.pixelWidth ?? curW,
      "ph": cur?.pixelHeight ?? curH,
    ])
  }

case "make-wallpapers":
  guard args.count >= 4, let pw = Int(args[2]), let ph = Int(args[3]) else {
    fail("usage: desk make-wallpapers <outDir> <pixelW> <pixelH>")
  }
  let dir = args[1]
  makeWallpaper(path: "\(dir)/wallpaper-dark.png", w: pw, h: ph, bright: false)
  makeWallpaper(path: "\(dir)/wallpaper-bright.png", w: pw, h: ph, bright: true)
  jsonPrint(["dark": "\(dir)/wallpaper-dark.png", "bright": "\(dir)/wallpaper-bright.png", "pw": pw, "ph": ph])

case "wallpaper":
  guard args.count >= 2 else { fail("usage: desk wallpaper <pngPath>") }
  let _ = NSApplication.shared
  let url = URL(fileURLWithPath: args[1])
  let options: [NSWorkspace.DesktopImageOptionKey: Any] = [
    .imageScaling: NSImageScaling.scaleAxesIndependently.rawValue,
    .allowClipping: true,
  ]
  for screen in NSScreen.screens {
    do {
      try NSWorkspace.shared.setDesktopImageURL(url, for: screen, options: options)
    } catch {
      fail("setDesktopImageURL failed: \(error)")
    }
  }
  jsonPrint(["ok": true, "path": url.path])

case "backdrop":
  guard args.count >= 2 else { fail("usage: desk backdrop <pngPath>") }
  guard let img = NSImage(contentsOfFile: args[1]) else { fail("cannot load backdrop image \(args[1])") }
  let app = NSApplication.shared
  app.setActivationPolicy(.accessory)
  var windows: [BackdropWindow] = []
  for screen in NSScreen.screens {
    let win = BackdropWindow(
      contentRect: screen.frame,
      styleMask: .borderless,
      backing: .buffered,
      defer: false
    )
    win.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopWindow)) + 1)
    win.ignoresMouseEvents = true
    win.isOpaque = true
    win.hasShadow = false
    win.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
    let view = NSImageView(frame: NSRect(origin: .zero, size: screen.frame.size))
    view.image = img
    view.imageScaling = .scaleAxesIndependently
    win.contentView = view
    win.orderBack(nil)
    windows.append(win)
  }
  fputs("backdrop ready\n", stderr)
  app.run()

case "hide-others":
  let keep = args.count >= 2 ? Int32(args[1]) ?? -1 : -1
  let selfPid = ProcessInfo.processInfo.processIdentifier
  var hidden: [String] = []
  for app in NSWorkspace.shared.runningApplications {
    if app.activationPolicy == .regular && app.processIdentifier != keep && app.processIdentifier != selfPid {
      if app.hide() {
        hidden.append(app.localizedName ?? "\(app.processIdentifier)")
      }
    }
  }
  jsonPrint(["hidden": hidden])

case "activate":
  guard args.count >= 2, let pid = Int32(args[1]) else { fail("usage: desk activate <pid>") }
  let app = NSRunningApplication(processIdentifier: pid)
  let ok = app?.activate(options: [.activateAllWindows]) ?? false
  let axApp = AXUIElementCreateApplication(pid)
  var winsRef: CFTypeRef?
  if AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &winsRef) == .success,
    let wins = winsRef as? [AXUIElement], let first = wins.first
  {
    AXUIElementSetAttributeValue(first, kAXMainAttribute as CFString, kCFBooleanTrue)
    AXUIElementPerformAction(first, kAXRaiseAction as CFString)
  }
  usleep(200_000)
  let front = NSWorkspace.shared.frontmostApplication
  jsonPrint([
    "activated": ok,
    "frontmostPid": front?.processIdentifier ?? 0,
    "frontmostName": front?.localizedName ?? "",
    "isActive": front?.processIdentifier == pid,
  ])

case "position":
  guard args.count >= 6,
    let pid = Int32(args[1]),
    let x = Double(args[2]),
    let y = Double(args[3]),
    let w = Double(args[4]),
    let h = Double(args[5])
  else {
    fail("usage: desk position <pid> <x> <y> <w> <h>")
  }
  let axApp = AXUIElementCreateApplication(pid)
  var winsRef: CFTypeRef?
  if AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &winsRef) == .success,
    let wins = winsRef as? [AXUIElement], let first = wins.first
  {
    var pt = CGPoint(x: x, y: y)
    var sz = CGSize(width: w, height: h)
    if let posVal = AXValueCreate(.cgPoint, &pt) {
      AXUIElementSetAttributeValue(first, kAXPositionAttribute as CFString, posVal)
    }
    if let szVal = AXValueCreate(.cgSize, &sz) {
      AXUIElementSetAttributeValue(first, kAXSizeAttribute as CFString, szVal)
    }
    if let posVal = AXValueCreate(.cgPoint, &pt) {
      AXUIElementSetAttributeValue(first, kAXPositionAttribute as CFString, posVal)
    }
  }
  usleep(250_000)
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
  for one in all where one[kCGWindowOwnerPID as String] as? Int == Int(pid) && one[kCGWindowLayer as String] as? Int == 0 {
    let b = one[kCGWindowBounds as String] as! [String: Double]
    jsonPrint(["x": b["X"]!, "y": b["Y"]!, "w": b["Width"]!, "h": b["Height"]!])
    exit(0)
  }
  fail("window not found for pid \(pid)")

case "crop":
  guard args.count >= 9,
    let x = Double(args[3]),
    let y = Double(args[4]),
    let w = Double(args[5]),
    let h = Double(args[6]),
    let sw = Double(args[7]),
    let sh = Double(args[8])
  else {
    fail("usage: desk crop <inPng> <outPng> <x> <y> <w> <h> <screenW> <screenH>")
  }
  let img = loadPNG(args[1])
  let sx = Double(img.width) / sw
  let sy = Double(img.height) / sh
  let px = max(0, Int(round(x * sx)))
  let py = max(0, Int(round(y * sy)))
  let pw = min(img.width - px, Int(round(w * sx)))
  let ph = min(img.height - py, Int(round(h * sy)))
  guard let cropped = img.cropping(to: CGRect(x: px, y: py, width: pw, height: ph)) else {
    fail("cropping failed for rect \(px),\(py),\(pw),\(ph) in \(img.width)x\(img.height)")
  }
  savePNG(cropped, to: args[2])
  jsonPrint([
    "imgW": img.width,
    "imgH": img.height,
    "cropX": px,
    "cropY": py,
    "cropW": cropped.width,
    "cropH": cropped.height,
    "scaleX": sx,
    "scaleY": sy,
  ])

case "sample-bands":
  guard args.count >= 8,
    let x = Double(args[2]),
    let y = Double(args[3]),
    let w = Double(args[4]),
    let h = Double(args[5]),
    let sw = Double(args[6]),
    let sh = Double(args[7])
  else {
    fail("usage: desk sample-bands <png> <x> <y> <w> <h> <screenW> <screenH>")
  }
  let img = loadPNG(args[1])
  let (iw, ih, bytes) = rgbaPixels(img)
  let sx = Double(iw) / sw
  let sy = Double(ih) / sh
  let px0 = Int(round(x * sx))
  let px1 = Int(round((x + w) * sx))
  let bands: [[String: Any]] = [0.12, 0.30, 0.50, 0.70, 0.88].map { (frac: Double) -> [String: Any] in
    let cy = y + h * frac
    let py0 = Int(round((cy - 4) * sy))
    let py1 = Int(round((cy + 4) * sy))
    return [
      "frac": frac,
      "y": cy,
      "rgb": meanRGB(bytes: bytes, imgW: iw, imgH: ih, x0: px0, y0: py0, x1: px1, y1: py1),
    ]
  }
  jsonPrint(["imgW": iw, "imgH": ih, "scaleX": sx, "scaleY": sy, "bands": bands])

case "grounds":
  guard args.count >= 5, let sw = Double(args[3]), let sh = Double(args[4]) else {
    fail("usage: desk grounds <png> <rects.json> <screenW> <screenH>")
  }
  let img = loadPNG(args[1])
  let (iw, ih, bytes) = rgbaPixels(img)
  let sx = Double(iw) / sw
  let sy = Double(ih) / sh
  let rects = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: args[2]))) as! [[Double]]
  jsonPrint(rects.map { r -> [Double] in
    var channels: [[UInt8]] = [[], [], []]
    for y in max(0, Int(r[1] * sy))..<max(1, min(ih, Int((r[1] + r[3]) * sy))) {
      for x in max(0, Int(r[0] * sx))..<max(1, min(iw, Int((r[0] + r[2]) * sx))) {
        for c in 0..<3 { channels[c].append(bytes[(y * iw + x) * 4 + c]) }
      }
    }
    return channels.map { $0.isEmpty ? 0 : Double($0.sorted()[$0.count / 2]) }
  })

default:
  fail("unknown command: \(args.first ?? "<none>")")
}
