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

let source = CGEventSource(stateID: .hidSystemState)
func post(_ code: CGKeyCode, _ down: Bool, _ flags: CGEventFlags) {
    let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)!
    event.flags = flags
    event.post(tap: .cghidEventTap)
}
let held: [String: (CGKeyCode, CGEventFlags)] = [
    "cmd": (0x37, .maskCommand), "ctrl": (0x3B, .maskControl), "shift": (0x38, .maskShift), "opt": (0x3A, .maskAlternate),
]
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

let SIDE = 16
func colour(_ pixel: UInt32) -> Int {
    var kind = 0
    for shift in [16, 8, 0] {
        let part = (pixel >> UInt32(shift)) & 255
        if part > 170 { kind = kind * 2 + 1 } else if part < 95 { kind = kind * 2 } else { return 0 }
    }
    return kind == 7 ? 0 : kind
}

final class Watch: NSObject, SCStreamOutput {
    let wide: Int, high: Int
    var sums: [UInt64]
    var changes: [(at: Double, squares: [Int32])] = []
    var colours: [(at: Double, kind: Int)] = [(0, 0)]
    var block: (x: Int, y: Int)?
    var frames = 0
    private let lock = NSLock()
    init(_ size: CGSize) {
        wide = Int(size.width) / SIDE
        high = Int(size.height) / SIDE
        sums = Array(repeating: 0, count: wide * high)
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
        if colours.last!.kind != kind { colours.append((time, kind)) }
        lock.unlock()
    }
    func read<T>(_ what: (Watch) -> T) -> T { lock.lock(); defer { lock.unlock() }; return what(self) }
    func large() -> Int { changes.filter { $0.squares.count > 90 }.count }
    func forget() { lock.lock(); changes.removeAll(); lock.unlock() }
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
func p95(_ all: [Double]) -> Double {
    guard !all.isEmpty else { return .nan }
    let s = all.sorted()
    return s[min(s.count - 1, Int(Double(s.count) * 0.95))]
}

switch args[1] {
case "access":
    let mode = CGDisplayCopyDisplayMode(CGMainDisplayID())!
    print("post events: \(CGPreflightPostEventAccess()) accessibility: \(AXIsProcessTrusted()) screen: \(CGPreflightScreenCaptureAccess()) points \(mode.width) x \(mode.height) pixels \(mode.pixelWidth) x \(mode.pixelHeight)")
case "window":
    guard let (_, place) = window(Int(args[2])!) else { fail("no window of \(args[2])") }
    print(Int(place.minX), Int(place.minY), Int(place.width), Int(place.height))
case "place":
    var windows: CFTypeRef?
    AXUIElementCopyAttributeValue(AXUIElementCreateApplication(pid_t(args[2])!), "AXWindows" as CFString, &windows)
    for one in windows as? [AXUIElement] ?? [] {
        var at = CGPoint(x: number(3), y: number(4)), size = CGSize(width: number(5), height: number(6))
        for _ in 0..<2 {
            AXUIElementSetAttributeValue(one, "AXPosition" as CFString, AXValueCreate(.cgPoint, &at)!)
            AXUIElementSetAttributeValue(one, "AXSize" as CFString, AXValueCreate(.cgSize, &size)!)
        }
    }
case "keys":
    for key in args.dropFirst(2) { _ = press(key); usleep(120000) }
case "click":
    let at = CGPoint(x: number(2), y: number(3))
    mouse(.mouseMoved, at); usleep(250000); mouse(.leftMouseDown, at); usleep(50000); mouse(.leftMouseUp, at); usleep(100000)

case "start":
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
    var letter: Double?, shown: Double?
    var letters = 0
    try await Task.sleep(nanoseconds: 100_000_000)
    while now() - began < 15 {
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

case "heard":
    // heard <pid> <letters> <ms between two> [skip]: measures only program-received latency, ZERO screen recording.
    guard let (_, place) = window(Int(args[2])!) else { fail("no window of \(args[2])") }
    let totalKeys = Int(args[3])!
    let gapMs = number(4)
    let skipKeys = args.count > 5 ? Int(args[5])! : 0
    try await Task.sleep(nanoseconds: 1_500_000_000)
    var clock: [Double] = []
    for _ in 0..<totalKeys {
        clock.append(Date().timeIntervalSince1970)
        post(0, true, []); post(0, false, [])
        try await Task.sleep(nanoseconds: UInt64(gapMs * 1e6) + UInt64.random(in: 0..<17_000_000))
    }
    try await Task.sleep(nanoseconds: 1_000_000_000)
    let heardAll = ((try? String(contentsOfFile: "/tmp/speed/heard.txt", encoding: .utf8)) ?? "")
        .split(separator: "\n").compactMap { Double($0) }.filter { $0 >= clock[0] - 0.002 }
    var matchedAll: [Double] = []
    var usedDeltas: [Double] = []
    if heardAll.count == clock.count {
        matchedAll = zip(clock, heardAll).map { ($1 - $0) * 1000 }
        usedDeltas = Array(matchedAll.dropFirst(skipKeys))
    } else {
        var idx = 0
        for (n, at) in clock.enumerated() {
            let next = n + 1 < clock.count ? clock[n + 1] : .infinity
            while idx < heardAll.count && heardAll[idx] < at - 0.002 { idx += 1 }
            if idx < heardAll.count && heardAll[idx] < next {
                let ms = (heardAll[idx] - at) * 1000
                matchedAll.append(ms)
                if n >= skipKeys { usedDeltas.append(ms) }
                idx += 1
            }
        }
    }
    let sorted = usedDeltas.sorted()
    let usedTotal = max(0, totalKeys - skipKeys)
    let payload: [String: Any] = [
        "heard_all_n": heardAll.count,
        "total_keys": totalKeys,
        "skip_keys": skipKeys,
        "used_n": sorted.count,
        "used_total": usedTotal,
        "median_ms": sorted.isEmpty ? -1.0 : (middle(sorted) * 10).rounded() / 10,
        "p95_ms": sorted.isEmpty ? -1.0 : (p95(sorted) * 10).rounded() / 10,
        "worst_ms": sorted.isEmpty ? -1.0 : (sorted.last! * 10).rounded() / 10,
        "window": "\(Int(place.width))x\(Int(place.height))",
        "samples_ms": usedDeltas.map { ($0 * 10).rounded() / 10 },
    ]
    let json = String(data: try! JSONSerialization.data(withJSONObject: payload), encoding: .utf8)!
    print("HEARD_JSON \(json)")

case "seen":
    let (stream, watch, place) = try await followWindow(Int(args[2])!)
    let totalKeys = Int(args[3])!
    let gapMs = number(4)
    let skipKeys = args.count > 5 ? Int(args[5])! : 0
    try await Task.sleep(nanoseconds: 1_500_000_000)
    guard watch.read({ $0.colours.last!.kind }) != 0 else {
        print("SEEN nothing: the block of echo.py is not in the window (\(Int(place.width))x\(Int(place.height)))")
        exit(0)
    }
    let frames = watch.read { $0.frames }, began = now()
    watch.forget()
    var pressed: [Double] = [], clock: [Double] = []
    for _ in 0..<totalKeys {
        pressed.append(now())
        clock.append(Date().timeIntervalSince1970)
        post(0, true, []); post(0, false, [])
        try await Task.sleep(nanoseconds: UInt64(gapMs * 1e6) + UInt64.random(in: 0..<17_000_000))
    }
    let rate = Double(watch.read { $0.frames } - frames) / (now() - began)
    let wide = Double(watch.read { $0.large() }) / (now() - began)
    try await Task.sleep(nanoseconds: 1_000_000_000)
    try await stream.stopCapture()
    var lateUsed: [Double] = []
    for (n, at) in pressed.enumerated() where n >= skipKeys {
        let next = n + 1 < pressed.count ? pressed[n + 1] : .infinity
        if let change = watch.colours.first(where: { $0.at > at && $0.at < next && $0.kind != 0 }) {
            lateUsed.append((change.at - at) * 1000)
        }
    }
    lateUsed.sort()
    let heardAll = ((try? String(contentsOfFile: "/tmp/speed/heard.txt", encoding: .utf8)) ?? "")
        .split(separator: "\n").compactMap { Double($0) }.filter { $0 >= clock[0] - 0.002 }
    var heardUsed: [Double] = []
    if heardAll.count == clock.count {
        heardUsed = Array(zip(clock, heardAll).map { ($1 - $0) * 1000 }.dropFirst(skipKeys))
    } else {
        var idx = 0
        for (n, at) in clock.enumerated() {
            let next = n + 1 < clock.count ? clock[n + 1] : .infinity
            while idx < heardAll.count && heardAll[idx] < at - 0.002 { idx += 1 }
            if idx < heardAll.count && heardAll[idx] < next {
                if n >= skipKeys { heardUsed.append((heardAll[idx] - at) * 1000) }
                idx += 1
            }
        }
    }
    heardUsed.sort()
    let usedTotal = max(0, totalKeys - skipKeys)
    let payload: [String: Any] = [
        "seen_n": lateUsed.count,
        "seen_total": usedTotal,
        "seen_median_ms": lateUsed.isEmpty ? -1.0 : (middle(lateUsed) * 10).rounded() / 10,
        "seen_p95_ms": lateUsed.isEmpty ? -1.0 : (p95(lateUsed) * 10).rounded() / 10,
        "seen_worst_ms": lateUsed.isEmpty ? -1.0 : (lateUsed.last! * 10).rounded() / 10,
        "heard_n": heardUsed.count,
        "heard_total": usedTotal,
        "heard_median_ms": heardUsed.isEmpty ? -1.0 : (middle(heardUsed) * 10).rounded() / 10,
        "heard_p95_ms": heardUsed.isEmpty ? -1.0 : (p95(heardUsed) * 10).rounded() / 10,
        "heard_worst_ms": heardUsed.isEmpty ? -1.0 : (heardUsed.last! * 10).rounded() / 10,
        "window": "\(Int(place.width))x\(Int(place.height))",
        "fps": (rate * 10).rounded() / 10,
        "large_fps": (wide * 10).rounded() / 10,
    ]
    let json = String(data: try! JSONSerialization.data(withJSONObject: payload), encoding: .utf8)!
    print("SEEN_JSON \(json)")

default:
    fail("no such command: \(args[1])")
}
