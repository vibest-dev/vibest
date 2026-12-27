// The mouse and the keyboard of the system, and what stands where in a picture.
import AppKit

setvbuf(stdout, nil, _IOLBF, 0)
let args = CommandLine.arguments
func fail(_ why: String) -> Never { print(why); exit(1) }
func said(_ value: Any) { print(String(data: try! JSONSerialization.data(withJSONObject: value), encoding: .utf8)!) }

switch args.count > 1 ? args[1] : "" {
case "rights":
    print("events: \(CGPreflightPostEventAccess()), accessibility: \(AXIsProcessTrusted()), screen: \(CGPreflightScreenCaptureAccess())")

case "window":  // window <pid>: the place of its largest window, in points
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as! [[String: Any]]
    let own = all.filter { $0[kCGWindowOwnerPID as String] as? Int == Int(args[2]) && $0[kCGWindowLayer as String] as? Int == 0 }
        .map { $0[kCGWindowBounds as String] as! [String: Double] }
    guard let place = own.max(by: { $0["Width"]! * $0["Height"]! < $1["Width"]! * $1["Height"]! }) else { fail("no window") }
    said([place["X"]!, place["Y"]!, place["Width"]!, place["Height"]!])

case "front":  // front <pid>
    NSRunningApplication(processIdentifier: pid_t(args[2])!)?.activate(options: [.activateAllWindows])

case "play":  // One act a line, as a JSON list; "ok" when it is over.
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
        case "move":  // x, y, seconds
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
        case "wheel":  // dy
            var left = number(1)
            while abs(left) >= 1 {
                let part = max(-24, min(24, left))
                CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 1, wheel1: Int32(part), wheel2: 0, wheel3: 0)!
                    .post(tap: .cghidEventTap)
                left -= part
                usleep(16_000)
            }
        case "type": for one in act[1] as! String { press(0, [], String(one)); usleep(30_000) }
        case "key":  // code, names of what is held with it
            press(CGKeyCode(number(1)), (act[2] as! [String]).reduce(into: []) { $0.formUnion(flags[$1]!) }, nil)
        case "wait": usleep(UInt32(number(1) * 1e6))
        case "menu":  // pid, menu, item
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

case "measure":  // measure <picture> <scale> <[[x, y, w, h], …]>: the three buttons and what is drawn in each place, in points
    guard let image = NSBitmapImageRep(data: try! Data(contentsOf: URL(fileURLWithPath: args[2])))?.cgImage else { fail("no picture") }
    let scale = Double(args[3])!, wide = image.width, high = image.height
    var pixels = [UInt8](repeating: 0, count: wide * high * 4)
    CGContext(data: &pixels, width: wide, height: high, bitsPerComponent: 8, bytesPerRow: wide * 4,
              space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        .draw(image, in: CGRect(x: 0, y: 0, width: wide, height: high))
    func pixel(_ x: Int, _ y: Int) -> (Int, Int, Int) {
        let at = (y * wide + x) * 4
        return (Int(pixels[at]), Int(pixels[at + 1]), Int(pixels[at + 2]))
    }
    /// The box around the pixels of a place that count, as its middle and its size.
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
            // What is drawn differs from the pixel in the corner of its place.
            let paper = pixel(min(max(x, 0), wide - 1), min(max(y, 0), high - 1))
            return box(x, y, w, h) { abs($0 - paper.0) + abs($1 - paper.1) + abs($2 - paper.2) > 120 }
        },
    ])

case "differs":  // differs <picture> <picture> <scale> <[[x, y, w, h], …]>: which part of each place is not the same in both
    let pictures = args[2...3].map { file -> (Int, Int, [UInt8]) in
        guard let image = NSBitmapImageRep(data: try! Data(contentsOf: URL(fileURLWithPath: file)))?.cgImage else { fail("no picture") }
        var pixels = [UInt8](repeating: 0, count: image.width * image.height * 4)
        CGContext(data: &pixels, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width * 4,
                  space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
            .draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        return (image.width, image.height, pixels)
    }
    let ((wide, high, one), (_, _, other)) = (pictures[0], pictures[1])
    guard one.count == other.count else { fail("pictures of two sizes") }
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

default: fail("rights | differs <picture> <picture> <scale> <places> | window <pid> | front <pid> | play | measure <picture> <scale> <places>")
}
