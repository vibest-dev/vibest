// Drives macOS input, inspects windows and status items (AX + CoreGraphics + pixel diff), and runs Vision OCR.
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import ImageIO
import Vision

setvbuf(stdout, nil, _IOLBF, 0)
let args = CommandLine.arguments
func fail(_ why: String) -> Never { print(why); exit(1) }
func said(_ value: Any) { print(String(data: try! JSONSerialization.data(withJSONObject: value), encoding: .utf8)!) }

func loadRgba(_ path: String) -> (Int, Int, [UInt8])? {
    guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
    let w = img.width, h = img.height
    var data = [UInt8](repeating: 0, count: w * h * 4)
    guard let ctx = CGContext(
        data: &data, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    return (w, h, data)
}

switch args.count > 1 ? args[1] : "" {
case "rights":
    print("events: \(CGPreflightPostEventAccess()), accessibility: \(AXIsProcessTrusted()), screen: \(CGPreflightScreenCaptureAccess())")

case "screen":
    let b = CGDisplayBounds(CGMainDisplayID())
    said([b.origin.x, b.origin.y, b.size.width, b.size.height])

case "window":
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as! [[String: Any]]
    let own = all.filter { $0[kCGWindowOwnerPID as String] as? Int == Int(args[2]) && $0[kCGWindowLayer as String] as? Int == 0 }
        .map { $0[kCGWindowBounds as String] as! [String: Double] }
    guard let place = own.max(by: { $0["Width"]! * $0["Height"]! < $1["Width"]! * $1["Height"]! }) else { fail("no window") }
    said([place["X"]!, place["Y"]!, place["Width"]!, place["Height"]!])

case "windows", "all-windows":
    let opts: CGWindowListOption = args[1] == "all-windows" ? [.optionAll] : [.optionOnScreenOnly]
    let all = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as! [[String: Any]]
    var rows: [[String: Any]] = []
    for one in all where one[kCGWindowOwnerPID as String] as? Int == Int(args[2]) {
        let layer = one[kCGWindowLayer as String] as? Int ?? -1
        let b = one[kCGWindowBounds as String] as! [String: Double]
        let alpha = one[kCGWindowAlpha as String] as? Double ?? 1.0
        let onscreen = one[kCGWindowIsOnscreen as String] as? Bool ?? false
        let name = one[kCGWindowName as String] as? String ?? ""
        rows.append(["layer": layer, "x": b["X"]!, "y": b["Y"]!, "w": b["Width"]!, "h": b["Height"]!, "alpha": alpha, "onscreen": onscreen, "name": name])
    }
    said(rows)

case "front":
    NSRunningApplication(processIdentifier: pid_t(args[2])!)?.activate(options: [.activateAllWindows])

case "place":
    var windows: CFTypeRef?
    AXUIElementCopyAttributeValue(AXUIElementCreateApplication(pid_t(args[2])!), "AXWindows" as CFString, &windows)
    for one in windows as? [AXUIElement] ?? [] {
        var at = CGPoint(x: Double(args[3])!, y: Double(args[4])!)
        var size = CGSize(width: Double(args[5])!, height: Double(args[6])!)
        for _ in 0..<2 {
            AXUIElementSetAttributeValue(one, "AXPosition" as CFString, AXValueCreate(.cgPoint, &at)!)
            AXUIElementSetAttributeValue(one, "AXSize" as CFString, AXValueCreate(.cgSize, &size)!)
        }
    }

case "status":
    let pid = pid_t(Int32(args[2])!)
    let mainBounds = CGDisplayBounds(CGMainDisplayID())
    let app = AXUIElementCreateApplication(pid)
    var extrasRef: CFTypeRef?
    var axHits: [[String: Any]] = []
    if AXUIElementCopyAttributeValue(app, "AXExtrasMenuBar" as CFString, &extrasRef) == .success, let extras = extrasRef {
        var childrenRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(extras as! AXUIElement, kAXChildrenAttribute as CFString, &childrenRef) == .success,
           let children = childrenRef as? [AXUIElement] {
            for child in children {
                var posRef: CFTypeRef?, sizeRef: CFTypeRef?
                if AXUIElementCopyAttributeValue(child, kAXPositionAttribute as CFString, &posRef) == .success,
                   AXUIElementCopyAttributeValue(child, kAXSizeAttribute as CFString, &sizeRef) == .success,
                   let posVal = posRef, let sizeVal = sizeRef {
                    var pos = CGPoint.zero, size = CGSize.zero
                    AXValueGetValue(posVal as! AXValue, .cgPoint, &pos)
                    AXValueGetValue(sizeVal as! AXValue, .cgSize, &size)
                    if size.width > 4 && size.height > 4 {
                        axHits.append(["kind": "ax", "x": Double(pos.x), "y": Double(pos.y), "w": Double(size.width), "h": Double(size.height)])
                    }
                }
            }
        }
    }
    if let onMain = axHits.first(where: {
        let x = $0["x"] as! Double, y = $0["y"] as! Double
        return x >= mainBounds.minX && x < mainBounds.maxX && y >= mainBounds.minY && y < mainBounds.minY + 60
    }) ?? axHits.first {
        said(onMain)
        exit(0)
    }
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
    var cgHits: [[String: Any]] = []
    for one in all {
        let layer = one[kCGWindowLayer as String] as? Int ?? -1
        if layer != 25 { continue }
        let ownerPid = one[kCGWindowOwnerPID as String] as? Int ?? -1
        let owner = (one[kCGWindowOwnerName as String] as? String ?? "").lowercased()
        let name = (one[kCGWindowName as String] as? String ?? "").lowercased()
        if ownerPid == Int(pid) || owner.contains("vibest") || name.contains("vibest") {
            let b = one[kCGWindowBounds as String] as! [String: Double]
            if b["Width"]! > 4 && b["Height"]! > 4 {
                cgHits.append(["kind": "cg", "x": b["X"]!, "y": b["Y"]!, "w": b["Width"]!, "h": b["Height"]!])
            }
        }
    }
    if let onMain = cgHits.first(where: {
        let x = $0["x"] as! Double, y = $0["y"] as! Double
        return x >= mainBounds.minX && x < mainBounds.maxX && y >= mainBounds.minY && y < mainBounds.minY + 60
    }) ?? cgHits.first {
        said(onMain)
        exit(0)
    }
    said(NSNull())

case "diffbar":
    guard let (w1, h1, a) = loadRgba(args[2]), let (w2, h2, b) = loadRgba(args[3]), w1 == w2 && h1 == h2 else {
        said(NSNull()); exit(0)
    }
    let rx = Double(args[4])!, ry = Double(args[5])!, rw = Double(args[6])!, rh = Double(args[7])!
    var minX = w1, maxX = -1, minY = h1, maxY = -1, changed = 0
    for y in 0..<h1 {
        for x in 0..<w1 {
            let i = (y * w1 + x) * 4
            let d = abs(Int(a[i]) - Int(b[i])) + abs(Int(a[i + 1]) - Int(b[i + 1])) + abs(Int(a[i + 2]) - Int(b[i + 2]))
            if d > 45 {
                changed += 1
                if x < minX { minX = x }; if x > maxX { maxX = x }
                if y < minY { minY = y }; if y > maxY { maxY = y }
            }
        }
    }
    if changed >= 24 && maxX > minX && maxY > minY {
        let sx = Double(w1) / rw, sy = Double(h1) / rh
        said([
            "kind": "diff",
            "x": rx + Double(minX) / sx, "y": ry + Double(minY) / sy,
            "w": Double(maxX - minX + 1) / sx, "h": Double(maxY - minY + 1) / sy, "changed": changed,
        ])
    } else {
        said(NSNull())
    }

case "words":
    let ask = VNRecognizeTextRequest()
    ask.usesLanguageCorrection = false
    try VNImageRequestHandler(url: URL(fileURLWithPath: args[2])).perform([ask])
    var rows: [[String: Any]] = []
    for line in ask.results ?? [] {
        let box = line.boundingBox
        let words = line.topCandidates(1).first?.string ?? ""
        rows.append(["x": box.midX, "y": 1 - box.midY, "text": words])
    }
    said(rows)

case "luma":
    guard let (w, h, data) = loadRgba(args[2]) else { fail("no picture") }
    let scale = args.count > 3 ? Double(args[3])! : 1.0
    let rx = args.count > 7 ? max(0, Int(Double(args[4])! * scale)) : 0
    let ry = args.count > 7 ? max(0, Int(Double(args[5])! * scale)) : 0
    let rw = args.count > 7 ? min(w - rx, Int(Double(args[6])! * scale)) : w
    let rh = args.count > 7 ? min(h - ry, Int(Double(args[7])! * scale)) : h
    var sumLuma = 0.0, count = 0, vividBlue = 0
    for y in ry..<(ry + max(1, rh)) {
        for x in rx..<(rx + max(1, rw)) {
            let i = (y * w + x) * 4
            let r = Int(data[i]), g = Int(data[i + 1]), b = Int(data[i + 2])
            sumLuma += 0.2126 * Double(r) + 0.7152 * Double(g) + 0.0722 * Double(b)
            if b > 140 && b > r + 60 { vividBlue += 1 }
            count += 1
        }
    }
    said(["meanLuma": sumLuma / Double(max(1, count)), "vividBlue": vividBlue, "pixels": count])

case "menu":
    func value(_ of: AXUIElement, _ name: String) -> CFTypeRef? {
        var found: CFTypeRef?
        AXUIElementCopyAttributeValue(of, name as CFString, &found)
        return found
    }
    func inside(_ of: AXUIElement) -> [AXUIElement] { value(of, kAXChildrenAttribute) as? [AXUIElement] ?? [] }
    func titled(_ title: String, _ all: [AXUIElement]) -> AXUIElement? {
        all.first { value($0, kAXTitleAttribute) as? String == title }
    }
    let bar = value(AXUIElementCreateApplication(pid_t(Int(args[2])!)), kAXMenuBarAttribute).map { inside($0 as! AXUIElement) } ?? []
    guard let menu = titled(args[3], bar), let item = titled(args[4], inside(menu).flatMap(inside)),
          AXUIElementPerformAction(item, kAXPressAction as CFString) == .success else { fail("no menu item: \(args[3]) -> \(args[4])") }
    print("ok")

case "play":
    let source = CGEventSource(stateID: .hidSystemState)
    var at = CGEvent(source: nil)!.location
    var held = false
    func post(_ type: CGEventType, _ button: CGMouseButton = .left, _ clicks: Int64 = 1) {
        let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: at, mouseButton: button)!
        event.setIntegerValueField(.mouseEventClickState, value: clicks)
        event.post(tap: .cghidEventTap)
    }
    func press(_ code: CGKeyCode, _ flags: CGEventFlags, _ text: String?) {
        for down in [true, false] {
            let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)!
            event.flags = flags
            if let text { event.keyboardSetUnicodeString(stringLength: text.utf16.count, unicodeString: Array(text.utf16)) }
            event.post(tap: .cghidEventTap)
            usleep(20_000)
        }
    }
    let flags: [String: CGEventFlags] = ["cmd": .maskCommand, "shift": .maskShift, "alt": .maskAlternate, "ctrl": .maskControl]
    while let line = readLine() {
        let act = try! JSONSerialization.jsonObject(with: Data(line.utf8)) as! [Any]
        func number(_ place: Int) -> Double { (act[place] as! NSNumber).doubleValue }
        switch act[0] as! String {
        case "move":
            let from = at, steps = max(1, Int(number(3) * 60))
            for step in 1...steps {
                let part = Double(step) / Double(steps), eased = part * part * (3 - 2 * part)
                at = CGPoint(x: from.x + (number(1) - from.x) * eased, y: from.y + (number(2) - from.y) * eased)
                post(held ? .leftMouseDragged : .mouseMoved)
                usleep(16_000)
            }
        case "down": held = true; post(.leftMouseDown, .left, Int64(number(1)))
        case "up": held = false; post(.leftMouseUp, .left, Int64(number(1)))
        case "right": post(.rightMouseDown, .right); usleep(60_000); post(.rightMouseUp, .right)
        case "wheel":
            var left = number(1)
            while abs(left) >= 1 {
                let part = max(-24, min(24, left))
                CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 1, wheel1: Int32(part), wheel2: 0, wheel3: 0)!
                    .post(tap: .cghidEventTap)
                left -= part
                usleep(16_000)
            }
        case "type": for one in act[1] as! String { press(0, [], String(one)); usleep(30_000) }
        case "key":
            press(CGKeyCode(number(1)), (act[2] as! [String]).reduce(into: []) { $0.formUnion(flags[$1]!) }, nil)
        case "wait": usleep(UInt32(number(1) * 1e6))
        case "menu":
            func value(_ of: AXUIElement, _ name: String) -> CFTypeRef? {
                var found: CFTypeRef?
                AXUIElementCopyAttributeValue(of, name as CFString, &found)
                return found
            }
            func inside(_ of: AXUIElement) -> [AXUIElement] { value(of, kAXChildrenAttribute) as? [AXUIElement] ?? [] }
            func titled(_ title: String, _ all: [AXUIElement]) -> AXUIElement? {
                all.first { value($0, kAXTitleAttribute) as? String == title }
            }
            let bar = value(AXUIElementCreateApplication(pid_t(number(1))), kAXMenuBarAttribute).map { inside($0 as! AXUIElement) } ?? []
            guard let menu = titled(act[2] as! String, bar), let item = titled(act[3] as! String, inside(menu).flatMap(inside)),
                  AXUIElementPerformAction(item, kAXPressAction as CFString) == .success else { fail("no menu item: \(line)") }
        default: fail("unknown: \(line)")
        }
        print("ok")
    }

case "measure":
    guard let (wide, high, pixels) = loadRgba(args[2]) else { fail("no picture") }
    let scale = Double(args[3])!
    func pixel(_ x: Int, _ y: Int) -> (Int, Int, Int) {
        let at = (y * wide + x) * 4
        return (Int(pixels[at]), Int(pixels[at + 1]), Int(pixels[at + 2]))
    }
    func box(_ x: Int, _ y: Int, _ w: Int, _ h: Int, _ counts: ((Int, Int, Int)) -> Bool) -> Any {
        var (left, top, right, bottom) = (Int.max, Int.max, -1, -1)
        for down in max(0, y)..<min(high, y + h) {
            for across in max(0, x)..<min(wide, x + w) where counts(pixel(across, down)) {
                (left, top, right, bottom) = (min(left, across), min(top, down), max(right, across), max(bottom, down))
            }
        }
        if right < 0 { return NSNull() }
        return ["x": Double(left + right + 1) / 2 / scale, "y": Double(top + bottom + 1) / 2 / scale,
                "w": Double(right - left + 1) / scale, "h": Double(bottom - top + 1) / scale]
    }
    let corner = Int(100 * scale), row = Int(60 * scale)
    let places = try! JSONSerialization.jsonObject(with: Data(args[4].utf8)) as! [[Double]]
    said([
        "red": box(0, 0, corner, row) { $0 > 200 && $1 < 140 && $2 < 140 },
        "yellow": box(0, 0, corner, row) { $0 > 200 && $1 > 150 && $2 < 120 },
        "green": box(0, 0, corner, row) { $0 < 120 && $1 > 150 && $2 < 140 },
        "ink": places.map { place -> Any in
            let (x, y, w, h) = (Int(place[0] * scale), Int(place[1] * scale), Int(place[2] * scale), Int(place[3] * scale))
            let paper = pixel(min(max(x, 0), wide - 1), min(max(y, 0), high - 1))
            return box(x, y, w, h) { abs($0 - paper.0) + abs($1 - paper.1) + abs($2 - paper.2) > 120 }
        },
    ])

case "differs":
    guard let (wide, high, one) = loadRgba(args[2]), let (_, _, other) = loadRgba(args[3]), one.count == other.count else {
        fail("pictures of two sizes")
    }
    let places = try! JSONSerialization.jsonObject(with: Data(args[5].utf8)) as! [[Double]]
    said(places.map { place -> Double in
        let (x, y, w, h) = (place[0], place[1], place[2], place[3])
        func edge(_ at: Double, _ most: Int) -> Int { min(most, max(0, Int(at * Double(args[4])!))) }
        var (all, not) = (0, 0)
        for down in edge(y, high)..<edge(y + h, high) {
            for across in edge(x, wide)..<edge(x + w, wide) {
                let at = (down * wide + across) * 4
                all += 1
                if (0..<3).reduce(0, { $0 + abs(Int(one[at + $1]) - Int(other[at + $1])) }) > 6 { not += 1 }
            }
        }
        return Double(not) / Double(max(all, 1))
    })

default:
    fail("unknown command")
}
