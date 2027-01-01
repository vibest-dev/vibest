import AppKit

// The hands and eyes of the walk: displays, windows, one click.
let args = CommandLine.arguments

func modes(_ display: CGDirectDisplayID) -> [CGDisplayMode] {
    let all = [kCGDisplayShowDuplicateLowResolutionModes as String: true] as CFDictionary
    return CGDisplayCopyAllDisplayModes(display, all) as? [CGDisplayMode] ?? []
}
func read(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(e, name as CFString, &value) == .success ? value : nil
}
func mouse(_ x: Double, _ y: Double, _ types: [CGEventType], _ button: CGMouseButton = .left) {
    for type in types {
        CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: button)!.post(tap: .cghidEventTap)
        usleep(90000)
    }
}


func dumpAX(_ e: AXUIElement, _ depth: Int, _ seen: inout Int) {
    seen += 1
    if seen > 6000 || depth > 50 { return }
    let names = ["AXTitle", "AXDescription", "AXValue"].compactMap { read(e, $0) as? String }.filter { !$0.isEmpty }
    if let name = names.first {
        var p = CGPoint.zero
        var s = CGSize.zero
        if let v = read(e, "AXPosition") { AXValueGetValue(v as! AXValue, .cgPoint, &p) }
        if let v = read(e, "AXSize") { AXValueGetValue(v as! AXValue, .cgSize, &s) }
        let row: [String: Any] = [
            "role": read(e, "AXRole") as? String ?? "",
            "name": String(name.prefix(180)),
            "on": (read(e, "AXSelected") as? Bool) ?? false,
            "enabled": (read(e, "AXEnabled") as? Bool) ?? true,
            "x": p.x, "y": p.y, "w": s.width, "h": s.height,
        ]
        if let data = try? JSONSerialization.data(withJSONObject: row), let line = String(data: data, encoding: .utf8) {
            print(line)
        }
    }
    for c in (read(e, "AXChildren") as? [AXUIElement]) ?? [] { dumpAX(c, depth + 1, &seen) }
}

switch args[1] {
case "displays":
    // Every display with its place, and every mode it can show: number, points, pixels.
    var ids = [CGDirectDisplayID](repeating: 0, count: 8)
    var count: UInt32 = 0
    CGGetActiveDisplayList(8, &ids, &count)
    for id in ids.prefix(Int(count)) {
        let at = CGDisplayBounds(id)
        print("display \(id) \(Int(at.minX)) \(Int(at.minY)) \(Int(at.width)) \(Int(at.height))")
        for (n, mode) in modes(id).enumerated() { print("mode \(id) \(n) \(mode.width)x\(mode.height) \(mode.pixelWidth)x\(mode.pixelHeight)") }
    }
case "mode":
    // mode <display> <number>
    let id = CGDirectDisplayID(args[2])!
    print("set mode: \(CGDisplaySetDisplayMode(id, modes(id)[Int(args[3])!], nil).rawValue)")
case "window":
    // window <program>: number, pid, x, y, width, height of its largest window
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as! [[String: Any]]
    let found = all.compactMap { one -> (Double, String)? in
        guard let b = one[kCGWindowBounds as String] as? [String: Double], one[kCGWindowLayer as String] as? Int == 0,
              (one[kCGWindowOwnerName as String] as? String ?? "").lowercased().contains(args[2].lowercased()) else { return nil }
        return (b["Width"]! * b["Height"]!, "\(one[kCGWindowNumber as String]!) \(one[kCGWindowOwnerPID as String]!) \(Int(b["X"]!)) \(Int(b["Y"]!)) \(Int(b["Width"]!)) \(Int(b["Height"]!))")
    }
    guard let largest = found.max(by: { $0.0 < $1.0 }) else { exit(1) }
    print(largest.1)
case "place":
    // place <pid> <x> <y> <width> <height>: moves the first window of a program
    let app = AXUIElementCreateApplication(pid_t(args[2])!)
    guard let window = (read(app, "AXWindows") as? [AXUIElement])?.first else { print("no window; accessibility: \(AXIsProcessTrusted())"); exit(1) }
    var at = CGPoint(x: Double(args[3])!, y: Double(args[4])!)
    var size = CGSize(width: Double(args[5])!, height: Double(args[6])!)
    for _ in 0..<2 {
        AXUIElementSetAttributeValue(window, "AXPosition" as CFString, AXValueCreate(.cgPoint, &at)!)
        AXUIElementSetAttributeValue(window, "AXSize" as CFString, AXValueCreate(.cgSize, &size)!)
        usleep(300000)
    }
case "click":
    // click <x> <y>, in points of the screen
    mouse(Double(args[2])!, Double(args[3])!, [.mouseMoved, .leftMouseDown, .leftMouseUp])
case "rightclick":
    mouse(Double(args[2])!, Double(args[3])!, [.mouseMoved, .rightMouseDown, .rightMouseUp], .right)
case "key":
    let code = CGKeyCode(args[2])!
    CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true)!.post(tap: .cghidEventTap)
    usleep(60000)
    CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false)!.post(tap: .cghidEventTap)
case "move":
    mouse(Double(args[2])!, Double(args[3])!, [.mouseMoved])
case "drag":
    let x1 = Double(args[2])!, y1 = Double(args[3])!, x2 = Double(args[4])!, y2 = Double(args[5])!
    mouse(x1, y1, [.mouseMoved, .leftMouseDown])
    for step in 1...8 {
        let t = Double(step) / 8.0
        mouse(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, [.leftMouseDragged])
    }
    mouse(x2, y2, [.leftMouseUp])
case "cmdc":
    let down = CGEvent(keyboardEventSource: nil, virtualKey: 8, keyDown: true)!
    down.flags = .maskCommand
    down.post(tap: .cghidEventTap)
    usleep(60000)
    let up = CGEvent(keyboardEventSource: nil, virtualKey: 8, keyDown: false)!
    up.flags = .maskCommand
    up.post(tap: .cghidEventTap)
case "double":
    let x = Double(args[2])!, y = Double(args[3])!
    mouse(x, y, [.mouseMoved])
    for count in 1...2 {
        for type in [CGEventType.leftMouseDown, CGEventType.leftMouseUp] {
            let e = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)!
            e.setIntegerValueField(.mouseEventClickState, value: Int64(count))
            e.post(tap: .cghidEventTap)
            usleep(50000)
        }
        usleep(90000)
    }
case "type":
    let text = args.dropFirst(2).joined(separator: " ")
    let board = NSPasteboard.general
    board.clearContents()
    board.setString(text, forType: .string)
    usleep(120000)
    for down in [true, false] {
        let e = CGEvent(keyboardEventSource: nil, virtualKey: 9, keyDown: down)!
        e.flags = .maskCommand
        e.post(tap: .cghidEventTap)
        usleep(50000)
    }
case "scroll":
    let x = Double(args[2])!, y = Double(args[3])!
    let w1 = Int32(args[4])!, w2 = Int32(args[5])!
    mouse(x, y, [.mouseMoved])
    usleep(40000)
    if let e = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: w1, wheel2: w2, wheel3: 0) {
        e.location = CGPoint(x: x, y: y)
        e.post(tap: .cghidEventTap)
    }
case "tree":
    let app = AXUIElementCreateApplication(pid_t(args[2])!)
    AXUIElementSetMessagingTimeout(app, 3)
    var seen = 0
    dumpAX(app, 0, &seen)
    fputs("nodes \(seen) trusted \(AXIsProcessTrusted())\n", stderr)
default:
    exit(2)
}
