import AppKit
import ScreenCaptureKit

// Drives a Mac as a person does, with events of the system, and measures what a person sees, with ScreenCaptureKit.
// swiftc -O -swift-version 5 -o speed speed.swift
setvbuf(stdout, nil, _IOLBF, 0)
let args = CommandLine.arguments
func number(_ at: Int) -> Double { Double(args[at])! }
func fail(_ why: String) -> Never { print(why); exit(1) }

func seconds(_ host: UInt64) -> Double {
    var base = mach_timebase_info_data_t()
    mach_timebase_info(&base)
    return Double(host) * Double(base.numer) / Double(base.denom) / 1e9
}
func now() -> Double { seconds(mach_absolute_time()) }
func pause(_ time: Double) { usleep(UInt32(max(0, time) * 1e6)) }
func until(_ at: Double) { pause(at - now()) }

// ---- keys and the mouse

let source = CGEventSource(stateID: .hidSystemState)
func post(_ code: CGKeyCode, _ down: Bool, _ flags: CGEventFlags) {
    let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)!
    event.flags = flags
    event.post(tap: .cghidEventTap)
}
let held: [String: (CGKeyCode, CGEventFlags)] = [
    "cmd": (0x37, .maskCommand), "ctrl": (0x3B, .maskControl), "shift": (0x38, .maskShift), "opt": (0x3A, .maskAlternate),
]
/// Presses "cmd+18" and answers when its last key went down.
func press(_ said: String) -> Double {
    let parts = said.split(separator: "+").map { String($0) }
    let code = CGKeyCode(parts.last!)!
    let with = parts.dropLast().map { held[$0]! }
    var flags: CGEventFlags = []
    for one in with { flags.formUnion(one.1); post(one.0, true, flags); usleep(40000) }
    let at = now()
    post(code, true, flags); usleep(30000); post(code, false, flags); usleep(30000)
    for one in with.reversed() { flags.subtract(one.1); post(one.0, false, flags); usleep(40000) }
    return at
}
func mouse(_ type: CGEventType, _ at: CGPoint) {
    CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: at, mouseButton: .left)!.post(tap: .cghidEventTap)
}
/// One step of two fingers on a trackpad. Phases: 1 began, 2 changed, 4 ended.
func wheel(_ points: Double, _ phase: Int64) {
    let event = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 1, wheel1: Int32(points), wheel2: 0, wheel3: 0)!
    event.setIntegerValueField(CGEventField(rawValue: 88)!, value: 1)
    event.setIntegerValueField(CGEventField(rawValue: 99)!, value: phase)
    event.post(tap: .cghidEventTap)
}

// ---- windows

/// The largest window of a program.
func window(_ pid: Int) -> (CGWindowID, CGRect)? {
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as! [[String: Any]]
    var found: (CGWindowID, CGRect)?
    for one in all {
        guard one[kCGWindowOwnerPID as String] as? Int == pid, one[kCGWindowLayer as String] as? Int == 0,
              let id = one[kCGWindowNumber as String] as? Int, let bounds = one[kCGWindowBounds as String] as? [String: Double],
              let x = bounds["X"], let y = bounds["Y"], let width = bounds["Width"], let height = bounds["Height"] else { continue }
        let place = CGRect(x: x, y: y, width: width, height: height)
        if found == nil || place.width * place.height > found!.1.width * found!.1.height { found = (CGWindowID(id), place) }
    }
    return found
}

func said(_ element: AXUIElement, _ name: String) -> String {
    var value: CFTypeRef?
    AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return value as? String ?? ""
}
/// What a screen reader is told: role, words and place of everything.
func tell(_ element: AXUIElement, _ depth: Int) {
    let words = ["AXTitle", "AXDescription", "AXValue"].map { said(element, $0) }.filter { !$0.isEmpty }
    if !words.isEmpty {
        var at: CFTypeRef?, size: CFTypeRef?
        var point = CGPoint.zero, extent = CGSize.zero
        AXUIElementCopyAttributeValue(element, "AXPosition" as CFString, &at)
        AXUIElementCopyAttributeValue(element, "AXSize" as CFString, &size)
        if let at { AXValueGetValue(at as! AXValue, .cgPoint, &point) }
        if let size { AXValueGetValue(size as! AXValue, .cgSize, &extent) }
        let what = words.joined(separator: " | ").replacingOccurrences(of: "\n", with: " ").prefix(60)
        print("\(said(element, "AXRole")) \(Int(point.x)),\(Int(point.y)) \(Int(extent.width))x\(Int(extent.height)) \(what)")
    }
    var children: CFTypeRef?
    AXUIElementCopyAttributeValue(element, "AXChildren" as CFString, &children)
    if depth < 40, let children = children as? [AXUIElement] { for child in children { tell(child, depth + 1) } }
}

// ---- pictures

let SIDE = 16
/// Which of the six colours of echo.py this is, 0 for none.
func colour(_ pixel: UInt32) -> Int {
    var kind = 0
    for shift in [16, 8, 0] {
        let part = (pixel >> UInt32(shift)) & 255
        if part > 170 { kind = kind * 2 + 1 } else if part < 95 { kind = kind * 2 } else { return 0 }
    }
    return kind == 7 ? 0 : kind
}

/// Writes down which squares of 16 points change in every picture, and the colour of the block of echo.py.
final class Watch: NSObject, SCStreamOutput {
    let wide: Int, high: Int
    var sums: [UInt64]
    /// How bright every square is, and these of every picture that changed one, when they are wanted.
    var means: [UInt8]
    var pictures: [(at: Double, means: [UInt8])] = []
    var keeps = false
    var changes: [(at: Double, squares: [Int32])] = []
    var colours: [(at: Double, kind: Int)] = [(0, 0)]
    var block: (x: Int, y: Int)?
    var frames = 0
    private let lock = NSLock()
    init(_ size: CGSize) {
        wide = Int(size.width) / SIDE
        high = Int(size.height) / SIDE
        sums = Array(repeating: 0, count: wide * high)
        means = Array(repeating: 0, count: wide * high)
    }
    func stream(_ stream: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard let notes = CMSampleBufferGetSampleAttachmentsArray(buffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let host = notes.first?[.displayTime] as? UInt64, let image = CMSampleBufferGetImageBuffer(buffer) else { return }
        CVPixelBufferLockBaseAddress(image, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(image, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(image) else { return }
        let row = CVPixelBufferGetBytesPerRow(image)
        var changed: [Int32] = []
        sums.withUnsafeMutableBufferPointer { sums in
            for down in 0..<high {
                for across in 0..<wide {
                    var sum: UInt64 = 14695981039346656037
                    for line in 0..<SIDE {
                        let words = (base + (down * SIDE + line) * row + across * SIDE * 4).assumingMemoryBound(to: UInt64.self)
                        for word in 0..<(SIDE / 2) { sum = (sum ^ words[word]) &* 1099511628211 }
                    }
                    let square = down * wide + across
                    if sums[square] != sum { sums[square] = sum; changed.append(Int32(square)) }
                }
            }
        }
        if keeps {
            for square in changed {
                let across = Int(square) % wide, down = Int(square) / wide
                var light: UInt64 = 0
                for line in 0..<SIDE {
                    let bytes = (base + (down * SIDE + line) * row + across * SIDE * 4).assumingMemoryBound(to: UInt32.self)
                    for x in 0..<SIDE {
                        let pixel = bytes[x]
                        light += UInt64((pixel & 255) + ((pixel >> 8) & 255) + ((pixel >> 16) & 255))
                    }
                }
                means[Int(square)] = UInt8(light / UInt64(SIDE * SIDE * 3))
            }
        }
        func at(_ x: Int, _ y: Int) -> Int { colour((base + y * row + x * 4).assumingMemoryBound(to: UInt32.self).pointee) }
        func whole(_ x: Int, _ y: Int) -> Int {
            let kind = at(x, y)
            return kind != 0 && at(x + 48, y) == kind && at(x, y + 36) == kind && at(x + 48, y + 36) == kind && at(x + 24, y + 18) == kind ? kind : 0
        }
        var kind = 0
        if let block { kind = whole(block.x, block.y) }
        if kind == 0 {
            search: for y in stride(from: 8, to: high * SIDE - 40, by: 8) {
                for x in stride(from: 8, to: wide * SIDE - 52, by: 8) {
                    kind = whole(x, y)
                    if kind != 0 { block = (x, y); break search }
                }
            }
        }
        let time = seconds(host)
        lock.lock()
        frames += 1
        if !changed.isEmpty { changes.append((time, changed)) }
        if !changed.isEmpty && keeps { pictures.append((time, means)) }
        if colours.last!.kind != kind { colours.append((time, kind)) }
        lock.unlock()
    }
    func read<T>(_ what: (Watch) -> T) -> T { lock.lock(); defer { lock.unlock() }; return what(self) }
    /// Pictures that change more than all the working marks of a window do.
    func large() -> Int { changes.filter { $0.squares.count > 90 }.count }
    func forget() { lock.lock(); changes.removeAll(); pictures.removeAll(); lock.unlock() }
}

func follow(_ filter: SCContentFilter, _ size: CGSize, _ part: CGRect?) async throws -> (SCStream, Watch) {
    let config = SCStreamConfiguration()
    if let part { config.sourceRect = part }
    config.width = Int(size.width)
    config.height = Int(size.height)
    config.minimumFrameInterval = CMTime(value: 1, timescale: 120)
    config.queueDepth = 8
    config.showsCursor = false
    config.ignoreShadowsSingleWindow = true
    config.pixelFormat = kCVPixelFormatType_32BGRA
    config.colorSpaceName = CGColorSpace.sRGB
    let watch = Watch(size)
    let stream = SCStream(filter: filter, configuration: config, delegate: nil)
    try stream.addStreamOutput(watch, type: .screen, sampleHandlerQueue: DispatchQueue(label: "frames", qos: .userInteractive))
    try await stream.startCapture()
    return (stream, watch)
}
func followWindow(_ pid: Int) async throws -> (SCStream, Watch, CGRect) {
    guard let (id, place) = window(pid) else { fail("no window of \(pid)") }
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    guard let one = content.windows.first(where: { $0.windowID == id }) else { fail("window \(id) cannot be watched") }
    let (stream, watch) = try await follow(SCContentFilter(desktopIndependentWindow: one), place.size, nil)
    return (stream, watch, place)
}

func middle(_ all: [Double]) -> Double { all.isEmpty ? .nan : all.sorted()[all.count / 2] }
func text(_ all: [Double]) -> String { all.map { String(format: "%.0f", $0) }.joined(separator: " ") }

switch args[1] {
case "access":
    let mode = CGDisplayCopyDisplayMode(CGMainDisplayID())!
    print("post events: \(CGPreflightPostEventAccess()) accessibility: \(AXIsProcessTrusted()) screen: \(CGPreflightScreenCaptureAccess()) points \(mode.width) x \(mode.height) pixels \(mode.pixelWidth) x \(mode.pixelHeight)")
case "window":
    guard let (_, place) = window(Int(args[2])!) else { fail("no window of \(args[2])") }
    print(Int(place.minX), Int(place.minY), Int(place.width), Int(place.height))
case "place":
    // place <pid> <x> <y> <width> <height>
    var windows: CFTypeRef?
    AXUIElementCopyAttributeValue(AXUIElementCreateApplication(pid_t(args[2])!), "AXWindows" as CFString, &windows)
    for one in windows as? [AXUIElement] ?? [] {
        var at = CGPoint(x: number(3), y: number(4)), size = CGSize(width: number(5), height: number(6))
        for _ in 0..<2 {
            AXUIElementSetAttributeValue(one, "AXPosition" as CFString, AXValueCreate(.cgPoint, &at)!)
            AXUIElementSetAttributeValue(one, "AXSize" as CFString, AXValueCreate(.cgSize, &size)!)
        }
    }
case "ax":
    var windows: CFTypeRef?
    let app = AXUIElementCreateApplication(pid_t(args[2])!)
    AXUIElementCopyAttributeValue(app, "AXWindows" as CFString, &windows)
    for one in windows as? [AXUIElement] ?? [] { _ = said(one, "AXTitle"); tell(one, 0) }
case "keys":
    for key in args.dropFirst(2) { _ = press(key); usleep(120000) }
case "click":
    // click <x> <y>
    let at = CGPoint(x: number(2), y: number(3))
    mouse(.mouseMoved, at); usleep(300000); mouse(.leftMouseDown, at); usleep(60000); mouse(.leftMouseUp, at); usleep(100000)
case "cover":
    // cover <seconds>: an opaque window of another program over the whole screen, in front.
    NSApplication.shared.setActivationPolicy(.regular)
    let over = NSWindow(contentRect: NSScreen.main!.frame, styleMask: [], backing: .buffered, defer: false)
    over.backgroundColor = .darkGray
    over.isOpaque = true
    over.orderFrontRegardless()
    NSApplication.shared.activate(ignoringOtherApps: true)
    try await Task.sleep(nanoseconds: UInt64(number(2) * 1e9))

case "start":
    // start <app> <file with its environment> <x> <y> <width> <height>: from opening the app to its picture and the first letter.
    let place = CGRect(x: number(4), y: number(5), width: number(6), height: number(7))
    var environment: [String: String] = [:]
    for line in try String(contentsOfFile: args[3], encoding: .utf8).split(separator: "\n") {
        if let cut = line.firstIndex(of: "=") { environment[String(line[..<cut])] = String(line[line.index(after: cut)...]) }
    }
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    guard let display = content.displays.first(where: { $0.displayID == CGMainDisplayID() }) else { fail("no display") }
    let filter = SCContentFilter(display: display, excludingApplications: [], exceptingWindows: [])
    let (stream, watch) = try await follow(filter, place.size, place)
    try await Task.sleep(nanoseconds: 1_500_000_000)
    watch.forget()
    let config = NSWorkspace.OpenConfiguration()
    config.environment = environment
    config.activates = true
    config.createsNewApplicationInstance = true
    let app = URL(fileURLWithPath: args[2])
    let began = now()
    let opening = Task { try await NSWorkspace.shared.openApplication(at: app, configuration: config).processIdentifier }
    // Letters all the time, until one of them has changed the block that the terminal showed first.
    var letter: Double?, shown: Double?
    var letters = 0
    try await Task.sleep(nanoseconds: 100_000_000)
    while now() - began < 12 {
        let seen = watch.read { $0.colours.filter { $0.at > began && $0.kind != 0 } }
        shown = seen.first?.at
        if let next = seen.first(where: { $0.kind != seen[0].kind }) { letter = next.at; break }
        post(0, true, []); post(0, false, []); letters += 1
        try await Task.sleep(nanoseconds: 33_000_000)
    }
    try await Task.sleep(nanoseconds: UInt64(max(0, 6 - (now() - began)) * 1e9) + 1_000_000_000)
    try await stream.stopCapture()
    let pid = try await opening.value
    let end = now() - 1
    let block = watch.block ?? (x: -1000, y: -1000)
    // What moves for ever, such as a mark or a cursor, and the block itself are no part of the picture that has to be complete.
    var moving = Set<Int32>()
    for change in watch.changes where change.at > end { moving.formUnion(change.squares) }
    func counts(_ square: Int32) -> Bool {
        let x = Int(square) % watch.wide * SIDE, y = Int(square) / watch.wide * SIDE
        let inBlock = x > block.x - 40 && x < block.x + 140 && y > block.y - 40 && y < block.y + 120
        return !inBlock && !moving.contains(square)
    }
    var steps: [(ms: Double, count: Int)] = []
    for change in watch.changes where change.at > began && change.at <= end {
        let count = change.squares.filter(counts).count
        if count > 0 { steps.append((ms: (change.at - began) * 1000, count: count)) }
    }
    let all = watch.wide * watch.high
    let first = steps.first { $0.count > all / 5 }?.ms ?? .nan
    let last = steps.last?.ms ?? .nan
    func since(_ at: Double?) -> Double { at.map { ($0 - began) * 1000 } ?? .nan }
    print(String(format: "START pid %d: window %.0f ms, terminal %.0f, letter %.0f, complete %.0f (letters sent %d)", pid, first, since(shown), since(letter), last, letters))
    print("  pictures, ms:changed of \(all): " + steps.prefix(40).map { String(format: "%.0f:%d", $0.ms, $0.count) }.joined(separator: " "))

case "seen":
    // seen <pid> <letters> <ms between two>: how long after a key goes down the block of echo.py has another colour.
    let (stream, watch, _) = try await followWindow(Int(args[2])!)
    try await Task.sleep(nanoseconds: 1_500_000_000)
    guard watch.read({ $0.colours.last!.kind }) != 0 else { print("SEEN nothing: the block of echo.py is not in the window"); exit(0) }
    let frames = watch.read { $0.frames }, began = now()
    watch.forget()
    var pressed: [Double] = [], clock: [Double] = []
    for _ in 0..<Int(args[3])! {
        pressed.append(now())
        clock.append(Date().timeIntervalSince1970)
        post(0, true, []); post(0, false, [])
        try await Task.sleep(nanoseconds: UInt64(number(4) * 1e6) + UInt64.random(in: 0..<17_000_000))
    }
    let rate = Double(watch.read { $0.frames } - frames) / (now() - began), wide = Double(watch.read { $0.large() }) / (now() - began)
    try await Task.sleep(nanoseconds: 1_000_000_000)
    try await stream.stopCapture()
    var late: [Double] = []
    for (n, at) in pressed.enumerated() {
        let next = n + 1 < pressed.count ? pressed[n + 1] : .infinity
        if let change = watch.colours.first(where: { $0.at > at && $0.at < next && $0.kind != 0 }) { late.append((change.at - at) * 1000) }
    }
    late.sort()
    guard !late.isEmpty else { print("SEEN none of \(pressed.count)"); exit(0) }
    print(String(format: "SEEN %d of %d: middle %.1f ms, 95th %.1f, worst %.1f | %.0f pictures a second, %.0f of them with new rows of a terminal", late.count, pressed.count, middle(late), late[Int(Double(late.count) * 0.95)], late.last!, rate, wide))
    try? clock.map { String(format: "%.5f", $0) }.joined(separator: "\n").write(toFile: "/tmp/speed/posted.txt", atomically: true, encoding: .utf8)
    let heard = ((try? String(contentsOfFile: "/tmp/speed/heard.txt", encoding: .utf8)) ?? "").split(separator: "\n").compactMap { Double($0) }.filter { $0 >= clock[0] - 0.001 }
    if heard.count == clock.count {
        let way = zip(clock, heard).map { ($1 - $0) * 1000 }.sorted()
        print(String(format: "  until the program has it: middle %.1f ms, 95th %.1f", middle(way), way[Int(Double(way.count) * 0.95)]))
    } else { print("  the program heard \(heard.count) of \(clock.count)") }

case "pictures":
    // pictures <pid> <seconds>: how many the window gives when nobody touches it.
    let (stream, watch, _) = try await followWindow(Int(args[2])!)
    try await Task.sleep(nanoseconds: 1_000_000_000)
    let frames = watch.read { $0.frames }, began = now()
    watch.forget()
    try await Task.sleep(nanoseconds: UInt64(number(3) * 1e9))
    let took = now() - began
    print(String(format: "PICTURES %.0f a second, %.0f that change something, %.0f with new rows of a terminal", Double(watch.read { $0.frames } - frames) / took, Double(watch.read { $0.changes.count }) / took, Double(watch.read { $0.large() }) / took))
    try await stream.stopCapture()
case "acts":
    // acts <pid> <rounds> <name=key:cmd+18 | name=click:x,y>…: each in turn, from the key or the click to the first and the
    // last picture that it changes. "Looks finished" is when at most 2 squares are more than 3 of 255 from how bright they end.
    // Places are those of the window.
    let (stream, watch, place) = try await followWindow(Int(args[2])!)
    watch.keeps = true
    try await Task.sleep(nanoseconds: 1_000_000_000)
    var firsts: [String: [Double]] = [:], looks: [String: [Double]] = [:], stories: [String: String] = [:], lasts: [String: [Double]] = [:], shares: [String: [Double]] = [:], gaps: [String: [Double]] = [:]
    var names: [String] = []
    for round in 0..<Int(args[3])! {
        for step in args.dropFirst(4) {
            let name = String(step.prefix { $0 != "=" }), rest = step.dropFirst(name.count + 1)
            let kind = String(rest.prefix { $0 != ":" }), what = String(rest.dropFirst(kind.count + 1))
            if round == 0 { names.append(name) }
            var at = CGPoint.zero
            if kind == "click" {
                let both = what.split(separator: ",").map { Double($0)! }
                at = CGPoint(x: place.minX + both[0], y: place.minY + both[1])
                mouse(.mouseMoved, at)
                try await Task.sleep(nanoseconds: 500_000_000)
            }
            watch.forget()
            try await Task.sleep(nanoseconds: 700_000_000)
            let began: Double
            if kind == "click" { began = now(); mouse(.leftMouseDown, at); mouse(.leftMouseUp, at) } else { began = press(what) }
            try await Task.sleep(nanoseconds: UInt64(max(0, began + 2.7 - now()) * 1e9))
            let changes = watch.read { $0.changes }
            var moving = Set<Int32>()
            for change in changes where change.at <= began || change.at > began + 2 { moving.formUnion(change.squares) }
            var seen: [Double] = [], touched = Set<Int32>()
            for change in changes where change.at > began && change.at <= began + 2 {
                let squares = change.squares.filter { !moving.contains($0) }
                if squares.count > 1 { seen.append((change.at - began) * 1000); touched.formUnion(squares) }
            }
            guard let first = seen.first, let last = seen.last else { continue }
            let pictures = watch.read { $0.pictures }.filter { $0.at > began && $0.at <= began + 2 }
            var looks_finished = first
            if let end = pictures.last?.means {
                for (n, picture) in pictures.enumerated().dropLast() {
                    let differs = touched.filter { abs(Int(picture.means[Int($0)]) - Int(end[Int($0)])) > 3 }.count
                    // A text cursor that blinks is in two squares at most.
                    if differs > 2 { looks_finished = max(looks_finished, (pictures[n + 1].at - began) * 1000) }
                }
            }
            looks[name, default: []].append(looks_finished)
            // The pictures of the last round, each with where it changed something, in points of the window.
            var story: [String] = [], before = -100.0
            for change in changes where change.at > began && change.at <= began + 2 {
                let squares = change.squares.filter { !moving.contains($0) }.map { Int($0) }
                let ms = (change.at - began) * 1000
                if squares.count > 1 && (ms - before > 60 || ms == last) {
                    let xs = squares.map { $0 % watch.wide * SIDE }, ys = squares.map { $0 / watch.wide * SIDE }
                    story.append("\(Int(ms)):\(squares.count)@\(xs.min()!),\(ys.min()!)-\(xs.max()! + SIDE),\(ys.max()! + SIDE)")
                    before = ms
                }
            }
            stories[name] = story.joined(separator: " ")
            var longest = 0.0
            for (one, next) in zip(seen, seen.dropFirst()) { longest = max(longest, next - one) }
            firsts[name, default: []].append(first)
            lasts[name, default: []].append(last)
            shares[name, default: []].append(Double(touched.count) / Double(watch.wide * watch.high) * 100)
            gaps[name, default: []].append(longest)
        }
    }
    try await stream.stopCapture()
    for name in names {
        guard let first = firsts[name], let last = lasts[name] else { print("ACT \(name): nothing changed"); continue }
        let look = looks[name]!
        print(String(format: "ACT %@: first picture %.0f ms (worst %.0f), looks finished %.0f (worst %.0f), last change %.0f (worst %.0f), %.0f%% of the window, longest gap %.0f | looks finished %@", name as NSString, middle(first), first.max()!, middle(look), look.max()!, middle(last), last.max()!, middle(shares[name]!), gaps[name]!.max()!, text(look) as NSString))
        print("  " + stories[name]!)
    }

case "scroll":
    // scroll <pid> <x> <y> <points a step> <seconds> <rounds>: 120 steps a second there and back, as two fingers do.
    let (stream, watch, place) = try await followWindow(Int(args[2])!)
    let at = CGPoint(x: place.minX + number(3), y: place.minY + number(4))
    mouse(.mouseMoved, at)
    try await Task.sleep(nanoseconds: 1_200_000_000)
    let steps = Int(number(6) * 120)
    var every: [Double] = []
    for round in 0..<Int(args[7])! {
        for way in [1.0, -1.0] {
            watch.forget()
            let began = now()
            for step in 0..<steps {
                until(began + Double(step) / 120)
                wheel(number(5) * way, step == 0 ? 1 : 2)
            }
            wheel(0, 4)
            let ended = now()
            try await Task.sleep(nanoseconds: 900_000_000)
            var near: [Double] = []
            for change in watch.read({ $0.changes }) where change.at > began && change.at <= ended {
                let isNear = change.squares.contains { square in
                    let x = Int(square) % watch.wide * SIDE, y = Int(square) / watch.wide * SIDE
                    return abs(Double(x) - number(3)) < 100 && abs(Double(y) - number(4)) < 100
                }
                if isNear { near.append(change.at) }
            }
            var between: [Double] = []
            for (one, next) in zip(near, near.dropFirst()) { between.append((next - one) * 1000) }
            every += between
            let rate = Double(near.count) / (ended - began)
            // Of a view that moves all the time this is all of the time. A cursor that blinks there gives a long gap each time.
            let moves = between.filter { $0 <= 100 }.reduce(0, +) / 1000
            let first = near.first.map { ($0 - began) * 1000 } ?? .nan
            print(String(format: "  round %d %@: %.0f pictures a second, moves for %.1f of %.1f s, first after %.0f ms, longest gap %.0f ms, %d gaps over 34 ms", round + 1, way == 1 ? "there" : "back", rate, moves, ended - began, first, between.max() ?? .nan, between.filter { $0 > 34 }.count))
        }
    }
    try await stream.stopCapture()
    let time = every.reduce(0, +)
    print(String(format: "SCROLL: %.0f pictures a second, longest gap %.0f ms, %d of %d gaps over 34 ms, %d over 50", Double(every.count) / time * 1000, every.max() ?? .nan, every.filter { $0 > 34 }.count, every.count, every.filter { $0 > 50 }.count))
default:
    fail("no such command: \(args[1])")
}
