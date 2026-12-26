import AppKit
import Carbon

// Drives this machine as a person does.
let args = CommandLine.arguments
func number(_ at: Int) -> Double { Double(args[at])! }
func post(_ code: CGKeyCode, _ down: Bool, _ flags: CGEventFlags) {
    let event = CGEvent(keyboardEventSource: CGEventSource(stateID: .hidSystemState), virtualKey: code, keyDown: down)!
    event.flags = flags
    event.post(tap: .cghidEventTap)
}
let held: [String: (CGKeyCode, CGEventFlags)] = ["cmd": (0x37, .maskCommand), "ctrl": (0x3B, .maskControl), "shift": (0x38, .maskShift),
    "opt": (0x3A, CGEventFlags(rawValue: CGEventFlags.maskAlternate.rawValue | 0x20))]
func press(_ said: String) {
    let parts = said.split(separator: "+").map { String($0) }
    let code = CGKeyCode(parts.last!)!
    let with = parts.dropLast().map { held[$0]! }
    var flags: CGEventFlags = []
    for one in with { flags.formUnion(one.1); post(one.0, true, flags); usleep(40000) }
    post(code, true, flags); usleep(30000); post(code, false, flags); usleep(30000)
    for one in with.reversed() { flags.subtract(one.1); post(one.0, false, flags); usleep(40000) }
    usleep(120000)
}
func mouse(_ type: CGEventType, _ x: Double, _ y: Double, _ flags: CGEventFlags = [], _ wait: UInt32 = 60000) {
    let event = CGEvent(mouseEventSource: CGEventSource(stateID: .hidSystemState), mouseType: type, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)!
    if type != .mouseMoved { event.setIntegerValueField(.mouseEventClickState, value: 1) }
    event.flags = flags
    event.post(tap: .cghidEventTap)
    usleep(wait)
}
func windows() -> [(Int, String, Int, CGRect)] {
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as! [[String: Any]]
    return all.compactMap { one in
        guard let pid = one[kCGWindowOwnerPID as String] as? Int, let layer = one[kCGWindowLayer as String] as? Int,
              let b = one[kCGWindowBounds as String] as? [String: Double],
              let x = b["X"], let y = b["Y"], let w = b["Width"], let h = b["Height"] else { return nil }
        return (pid, one[kCGWindowOwnerName as String] as? String ?? "", layer, CGRect(x: x, y: y, width: w, height: h))
    }
}
func value(_ of: AXUIElement, _ name: String) -> AnyObject? {
    var found: AnyObject?
    return AXUIElementCopyAttributeValue(of, name as CFString, &found) == .success ? found : nil
}
var looked = 0
// The middle of the first thing on screen with this name, in a program that speaks to VoiceOver.
func find(_ of: AXUIElement, _ name: String, _ deep: Int) -> CGPoint? {
    looked += 1
    if deep > 25 || looked > 6000 { return nil }
    for part in ["AXTitle", "AXValue", "AXDescription", "AXFilename"] {
        if let said = value(of, part) as? String, said == name, let at = value(of, "AXPosition"), let size = value(of, "AXSize") {
            var point = CGPoint.zero, room = CGSize.zero
            AXValueGetValue(at as! AXValue, .cgPoint, &point); AXValueGetValue(size as! AXValue, .cgSize, &room)
            if room.width > 4 && room.height > 4 && room.height < 200 { return CGPoint(x: point.x + min(room.width / 2, 30), y: point.y + room.height / 2) }
        }
    }
    for child in value(of, "AXChildren") as? [AXUIElement] ?? [] { if let there = find(child, name, deep + 1) { return there } }
    return nil
}
switch args[1] {
case "access":
    let screen = NSScreen.main!.frame
    print("post events: \(CGPreflightPostEventAccess()) accessibility: \(AXIsProcessTrusted()) screen: \(CGPreflightScreenCaptureAccess()) \(Int(screen.width)) x \(Int(screen.height))")
case "window":
    let own = windows().filter { $0.0 == Int(args[2])! && $0.2 == 0 }.map { $0.3 }
    guard let found = own.max(by: { $0.width * $0.height < $1.width * $1.height }) else { print("no window of \(args[2])"); exit(1) }
    print(Int(found.minX), Int(found.minY), Int(found.width), Int(found.height))
case "windows":
    for (pid, name, layer, r) in windows() { print("\(pid)\t\(name)\tlayer \(layer)\t\(Int(r.minX)) \(Int(r.minY)) \(Int(r.width)) \(Int(r.height))") }
case "find":
    guard let there = find(AXUIElementCreateApplication(pid_t(args[2])!), args[3], 0) else { print("nothing named \(args[3]) after \(looked)"); exit(1) }
    print(Int(there.x), Int(there.y))
case "keys":
    for key in args.dropFirst(2) { press(key) }
case "click":
    // click X Y [cmd]: with cmd, Command is held as a person holds it.
    let with = args.count > 4 ? held[args[4]]! : (0, [])
    mouse(.mouseMoved, number(2) - 6, number(3) - 3); mouse(.mouseMoved, number(2), number(3))
    if args.count > 4 { post(with.0, true, with.1); usleep(400000) }
    mouse(.leftMouseDown, number(2), number(3), with.1); mouse(.leftMouseUp, number(2), number(3), with.1)
    if args.count > 4 { usleep(150000); post(with.0, false, []) }
case "over":
    // over X Y cmd SECONDS: rests there with Command held.
    let with = held[args[4]]!
    mouse(.mouseMoved, number(2) - 6, number(3)); mouse(.mouseMoved, number(2), number(3)); post(with.0, true, with.1); usleep(useconds_t(number(5) * 1e6)); post(with.0, false, [])
case "move":
    mouse(.mouseMoved, number(2) - 6, number(3) - 3); mouse(.mouseMoved, number(2), number(3))
case "drag":
    mouse(.mouseMoved, number(2), number(3)); mouse(.leftMouseDown, number(2), number(3))
    for step in 1...10 { mouse(.leftMouseDragged, number(2) + number(4) * Double(step) / 10, number(3) + number(5) * Double(step) / 10) }
    mouse(.leftMouseUp, number(2) + number(4), number(3) + number(5))
case "dnd":
    // dnd X Y TO-X TO-Y: takes a thing up, carries it there slowly, waits a moment and lets go.
    let (x, y, tx, ty) = (number(2), number(3), number(4), number(5))
    mouse(.mouseMoved, x, y, [], 200000); mouse(.leftMouseDown, x, y, [], 350000)
    let away = hypot(tx - x, ty - y)
    for step in 1...8 { mouse(.leftMouseDragged, x + (tx - x) / away * Double(step) * 2, y + (ty - y) / away * Double(step) * 2, [], 40000) }
    for step in 1...40 { mouse(.leftMouseDragged, x + (tx - x) * Double(step) / 40, y + (ty - y) * Double(step) / 40, [], 25000) }
    if args.count > 6 { usleep(300000); let shot = Process(); shot.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture"); shot.arguments = ["-x", args[6]]; try? shot.run(); shot.waitUntilExit() }
    for step in 1...6 { mouse(.leftMouseDragged, tx + Double(step % 2), ty, [], 120000) }
    mouse(.leftMouseUp, tx, ty, [], 300000)
case "wheel":
    // wheel X Y LINES TIMES
    mouse(.mouseMoved, number(2), number(3))
    for _ in 0..<Int(args[5])! { CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: Int32(args[4])!, wheel2: 0, wheel3: 0)!.post(tap: .cghidEventTap); usleep(16000) }
case "source":
    // An input method is enabled first, its modes after it; a mode alone cannot be selected.
    for source in TISCreateInputSourceList(nil, true)?.takeRetainedValue() as? [TISInputSource] ?? [] {
        guard let id = TISGetInputSourceProperty(source, kTISPropertyInputSourceID) else { continue }
        if args[2].hasPrefix((Unmanaged<CFString>.fromOpaque(id).takeUnretainedValue() as String) + ".") { print("its method, enable: \(TISEnableInputSource(source))") }
    }
    RunLoop.current.run(until: Date().addingTimeInterval(1))
    let filter = [kTISPropertyInputSourceID as String: args[2]] as CFDictionary
    let found = TISCreateInputSourceList(filter, true)?.takeRetainedValue() as? [TISInputSource] ?? []
    for source in found {
        let enabled = TISEnableInputSource(source)
        RunLoop.current.run(until: Date().addingTimeInterval(1))
        print("\(args[2]) enable: \(enabled) select: \(TISSelectInputSource(source))")
    }
    if found.isEmpty { print("no input source \(args[2])") }
    // An app takes the source over when it comes to the front, so a window of this program goes there for a moment.
    NSApplication.shared.setActivationPolicy(.accessory)
    let small = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 40, height: 40), styleMask: [.titled], backing: .buffered, defer: false)
    small.makeKeyAndOrderFront(nil)
    NSApplication.shared.activate(ignoringOtherApps: true)
    RunLoop.current.run(until: Date().addingTimeInterval(0.5))
case "sources":
    let all = TISCreateInputSourceList(nil, true)?.takeRetainedValue() as? [TISInputSource] ?? []
    for source in all { if let id = TISGetInputSourceProperty(source, kTISPropertyInputSourceID) { print(Unmanaged<CFString>.fromOpaque(id).takeUnretainedValue()) } }
default:
    exit(2)
}
