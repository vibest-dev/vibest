import AppKit

// The hands and eyes of the walk: displays, windows, the names on a window, one click.
let args = CommandLine.arguments

func modes(_ display: CGDirectDisplayID) -> [CGDisplayMode] {
    let all = [kCGDisplayShowDuplicateLowResolutionModes as String: true] as CFDictionary
    return CGDisplayCopyAllDisplayModes(display, all) as? [CGDisplayMode] ?? []
}
func read(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(e, name as CFString, &value) == .success ? value : nil
}
func frame(_ e: AXUIElement) -> CGRect {
    var at = CGPoint.zero, size = CGSize.zero
    if let v = read(e, "AXPosition") { AXValueGetValue(v as! AXValue, .cgPoint, &at) }
    if let v = read(e, "AXSize") { AXValueGetValue(v as! AXValue, .cgSize, &size) }
    return CGRect(origin: at, size: size)
}
var seen = 0
func named(_ e: AXUIElement, _ depth: Int = 0) -> [(String, String, CGRect)] {
    seen += 1
    if seen > 5000 || depth > 90 { return [] }
    let name = ["AXTitle", "AXDescription", "AXValue"].compactMap { read(e, $0) as? String }.first { !$0.isEmpty }
    let own = name.map { [(read(e, "AXRole") as? String ?? "", String($0.prefix(160)), frame(e))] } ?? []
    return own + ((read(e, "AXChildren") as? [AXUIElement]) ?? []).flatMap { named($0, depth + 1) }
}
func mouse(_ x: Double, _ y: Double, _ types: [CGEventType]) {
    for type in types {
        CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)!.post(tap: .cghidEventTap)
        usleep(90000)
    }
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
case "names":
    // names <pid>: everything on its windows that has a name
    for (role, name, at) in named(AXUIElementCreateApplication(pid_t(args[2])!)) {
        print(role, Int(at.minX), Int(at.minY), Int(at.width), Int(at.height), name.replacingOccurrences(of: "\n", with: " / "), separator: "\t")
    }
case "press":
    // press <pid> <name>: clicks the first thing of that name
    let all = named(AXUIElementCreateApplication(pid_t(args[2])!)).filter { $0.2.width > 0 }
    guard let it = all.first(where: { $0.1 == args[3] }) ?? all.first(where: { $0.1.hasPrefix(args[3]) }) else { print("nothing is called \(args[3])"); exit(1) }
    print("press \(it.1) at \(it.2)")
    mouse(it.2.midX, it.2.midY, [.mouseMoved, .leftMouseDown, .leftMouseUp])
case "click":
    // click <x> <y>, in points of the screen
    mouse(Double(args[2])!, Double(args[3])!, [.mouseMoved, .leftMouseDown, .leftMouseUp])
case "move":
    mouse(Double(args[2])!, Double(args[3])!, [.mouseMoved])
default:
    exit(2)
}
