import AppKit

// The system's own mouse and keyboard, for one window. Build: swiftc -O -swift-version 5 -o hand hand.swift
// hand window <pid>: x y width height id of its largest window. hand front <pid>: brings it to the front.
// hand at <x> <y>: what is on screen there.
// hand drag <x> <y> <x> <y>: presses, moves there and holds. hand up <x> <y>: lets go. hand key <code>: 53 is Escape.
let args = CommandLine.arguments
func number(_ at: Int) -> Double { Double(args[at])! }
func post(_ type: CGEventType, _ x: Double, _ y: Double) {
    CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)!.post(tap: .cghidEventTap)
    usleep(40000)
}
switch args[1] {
case "window":
    let all = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as! [[String: Any]]
    let own = all.filter { $0["kCGWindowOwnerPID"] as? Int == Int(args[2]) && $0["kCGWindowLayer"] as? Int == 0 }
    let placed = own.map { one -> (CGRect, Int) in
        (CGRect(dictionaryRepresentation: one["kCGWindowBounds"] as! CFDictionary)!, one["kCGWindowNumber"] as! Int)
    }
    guard let (r, id) = placed.max(by: { $0.0.width * $0.0.height < $1.0.width * $1.0.height }) else { exit(1) }
    print(Int(r.minX), Int(r.minY), Int(r.width), Int(r.height), id)
case "at":
    // at <x> <y>: the windows on screen under this point, the topmost first, and where the mouse is.
    let point = CGPoint(x: number(2), y: number(3))
    for one in CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]] {
        let r = CGRect(dictionaryRepresentation: one["kCGWindowBounds"] as! CFDictionary)!
        guard r.contains(point) else { continue }
        print(one["kCGWindowOwnerName"] ?? "?", "|", one["kCGWindowName"] ?? "", "| layer", one["kCGWindowLayer"] ?? "", "| alpha", one["kCGWindowAlpha"] ?? "", "|", Int(r.minX), Int(r.minY), Int(r.width), Int(r.height))
    }
    print("mouse", CGEvent(source: nil)!.location)
case "front":
    NSRunningApplication(processIdentifier: Int32(args[2])!)?.activate(options: [.activateIgnoringOtherApps])
case "key":
    for down in [true, false] { CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(args[2])!, keyDown: down)!.post(tap: .cghidEventTap); usleep(40000) }
case "up":
    post(.leftMouseUp, number(2), number(3))
default:
    let (x, y, dx, dy) = (number(2), number(3), number(4) - number(2), number(5) - number(3))
    post(.mouseMoved, x, y); usleep(200000); post(.leftMouseDown, x, y); usleep(100000)
    for step in 1...20 { post(.leftMouseDragged, x + dx * Double(step) / 20, y + dy * Double(step) / 20) }
    post(.leftMouseDragged, x + dx, y + dy)
}
