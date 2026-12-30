import AppKit
import Metal
import ScreenCaptureKit

// Drives macOS input/windows and measures key-to-pixel latency via ScreenCaptureKit.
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

let source = CGEventSource(stateID: .hidSystemState)
func postKey(_ code: CGKeyCode, _ down: Bool, _ flags: CGEventFlags = []) {
    let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)!
    event.flags = flags
    event.post(tap: .cghidEventTap)
}
func postMouse(_ type: CGEventType, _ at: CGPoint) {
    CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: at, mouseButton: .left)!.post(tap: .cghidEventTap)
}

func windowInfo(_ pid: Int) -> (CGWindowID, CGRect)? {
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as! [[String: Any]]
    var found: (CGWindowID, CGRect)?
    for one in all {
        guard one[kCGWindowOwnerPID as String] as? Int == pid,
              one[kCGWindowLayer as String] as? Int == 0,
              let id = one[kCGWindowNumber as String] as? Int,
              let bounds = one[kCGWindowBounds as String] as? [String: Double],
              let x = bounds["X"], let y = bounds["Y"], let w = bounds["Width"], let h = bounds["Height"]
        else { continue }
        let rect = CGRect(x: x, y: y, width: w, height: h)
        if found == nil || rect.width * rect.height > found!.1.width * found!.1.height {
            found = (CGWindowID(id), rect)
        }
    }
    return found
}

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
    var colours: [(at: Double, kind: Int)] = [(0, 0)]
    var block: (x: Int, y: Int)?
    var frames = 0
    private let lock = NSLock()

    init(_ size: CGSize) {
        wide = Int(size.width)
        high = Int(size.height)
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard let notes = CMSampleBufferGetSampleAttachmentsArray(buffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let host = notes.first?[.displayTime] as? UInt64,
              let image = CMSampleBufferGetImageBuffer(buffer)
        else { return }
        CVPixelBufferLockBaseAddress(image, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(image, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(image) else { return }
        let row = CVPixelBufferGetBytesPerRow(image)
        let imgW = CVPixelBufferGetWidth(image)
        let imgH = CVPixelBufferGetHeight(image)

        func at(_ x: Int, _ y: Int) -> Int {
            colour((base + y * row + x * 4).assumingMemoryBound(to: UInt32.self).pointee)
        }
        func whole(_ x: Int, _ y: Int) -> Int {
            if x + 48 >= imgW || y + 36 >= imgH { return 0 }
            let kind = at(x, y)
            return kind != 0
                && at(x + 48, y) == kind
                && at(x, y + 36) == kind
                && at(x + 48, y + 36) == kind
                && at(x + 24, y + 18) == kind ? kind : 0
        }
        var kind = 0
        if let block { kind = whole(block.x, block.y) }
        if kind == 0 {
            search: for y in stride(from: 8, to: max(9, imgH - 40), by: 8) {
                for x in stride(from: 8, to: max(9, imgW - 52), by: 8) {
                    kind = whole(x, y)
                    if kind != 0 { block = (x, y); break search }
                }
            }
        }
        let time = seconds(host)
        lock.lock()
        frames += 1
        if colours.last!.kind != kind { colours.append((time, kind)) }
        lock.unlock()
    }

    func read<T>(_ what: (Watch) -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return what(self)
    }
}

func percentile(_ sorted: [Double], _ p: Double) -> Double {
    guard !sorted.isEmpty else { return .nan }
    let idx = min(sorted.count - 1, max(0, Int(Double(sorted.count - 1) * p)))
    return sorted[idx]
}

func printJson(_ obj: Any) {
    let data = try! JSONSerialization.data(withJSONObject: obj)
    print(String(data: data, encoding: .utf8)!)
}

switch args.count > 1 ? args[1] : "" {
case "rights":
    let mode = CGDisplayCopyDisplayMode(CGMainDisplayID())!
    let dev = MTLCreateSystemDefaultDevice()
    let info: [String: Any] = [
        "post_events": CGPreflightPostEventAccess(),
        "accessibility": AXIsProcessTrusted(),
        "screen_capture": CGPreflightScreenCaptureAccess(),
        "points_w": mode.width,
        "points_h": mode.height,
        "pixels_w": mode.pixelWidth,
        "pixels_h": mode.pixelHeight,
        "refresh_hz": mode.refreshRate,
        "metal_name": dev?.name ?? "none",
        "metal_low_power": dev?.isLowPower ?? false,
        "metal_unified_memory": dev?.hasUnifiedMemory ?? false,
        "metal_stage_counters": dev?.supportsCounterSampling(.atStageBoundary) ?? false,
    ]
    printJson(info)

case "window":
    guard let (_, place) = windowInfo(Int(args[2])!) else { fail("no window of \(args[2])") }
    printJson(["x": Int(place.minX), "y": Int(place.minY), "w": Int(place.width), "h": Int(place.height)])

case "place":
    var windows: CFTypeRef?
    AXUIElementCopyAttributeValue(AXUIElementCreateApplication(pid_t(args[2])!), "AXWindows" as CFString, &windows)
    for one in windows as? [AXUIElement] ?? [] {
        var at = CGPoint(x: number(3), y: number(4))
        var size = CGSize(width: number(5), height: number(6))
        for _ in 0..<2 {
            AXUIElementSetAttributeValue(one, "AXPosition" as CFString, AXValueCreate(.cgPoint, &at)!)
            AXUIElementSetAttributeValue(one, "AXSize" as CFString, AXValueCreate(.cgSize, &size)!)
        }
    }
    usleep(300_000)
    if let (_, place) = windowInfo(Int(args[2])!) {
        printJson(["x": Int(place.minX), "y": Int(place.minY), "w": Int(place.width), "h": Int(place.height)])
    } else {
        printJson(["error": "no window after place"])
    }

case "front":
    NSRunningApplication(processIdentifier: pid_t(args[2])!)?.activate(options: [.activateAllWindows])

case "frontmost":
    let app = NSWorkspace.shared.frontmostApplication
    printJson([
        "pid": Int(app?.processIdentifier ?? 0),
        "name": app?.localizedName ?? "",
        "bundle": app?.bundleIdentifier ?? "",
    ])

case "click":
    let at = CGPoint(x: number(2), y: number(3))
    postMouse(.mouseMoved, at); usleep(150_000)
    postMouse(.leftMouseDown, at); usleep(50_000)
    postMouse(.leftMouseUp, at); usleep(100_000)

case "behind":
    // behind <x> <y> <w> <h> <seconds>: small foreground window of another app, NOT covering Vibest.
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    let screenH = NSScreen.main?.frame.height ?? 900
    let yCocoa = max(20, screenH - number(3) - number(5))
    let rect = NSRect(x: number(2), y: yCocoa, width: number(4), height: number(5))
    let win = NSWindow(contentRect: rect, styleMask: [.titled], backing: .buffered, defer: false)
    win.title = "OtherApp"
    win.backgroundColor = .windowBackgroundColor
    win.isOpaque = true
    win.makeKeyAndOrderFront(nil)
    app.activate(ignoringOtherApps: true)
    print("behind_ready")
    let deadline = Date(timeIntervalSinceNow: number(6))
    RunLoop.main.run(until: deadline)

case "seen":
    // seen <pid> <count> <gap_ms> <heard_file> <posted_file>
    let pid = Int(args[2])!
    let count = Int(args[3])!
    let gapMs = number(4)
    let heardFile = args[5]
    let postedFile = args[6]
    guard let (winId, place) = windowInfo(pid) else {
        printJson(["error": "no window"])
        exit(0)
    }
    var stream: SCStream?
    var watch: Watch?
    do {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let one = content.windows.first(where: { $0.windowID == winId }) else {
            printJson(["error": "window not shareable"])
            exit(0)
        }
        let config = SCStreamConfiguration()
        config.width = Int(place.width)
        config.height = Int(place.height)
        config.minimumFrameInterval = CMTime(value: 1, timescale: 120)
        config.queueDepth = 8
        config.showsCursor = false
        config.ignoreShadowsSingleWindow = true
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.colorSpaceName = CGColorSpace.sRGB
        let w = Watch(place.size)
        let s = SCStream(filter: SCContentFilter(desktopIndependentWindow: one), configuration: config, delegate: nil)
        try s.addStreamOutput(w, type: .screen, sampleHandlerQueue: DispatchQueue(label: "frames", qos: .userInteractive))
        try await s.startCapture()
        stream = s
        watch = w
    } catch {
        printJson(["error": "sc_start_failed: \(error)"])
        exit(0)
    }
    try await Task.sleep(nanoseconds: 1_500_000_000)
    let w = watch!
    let foundBlock = w.read { $0.colours.last!.kind } != 0
    let startFrames = w.read { $0.frames }
    let began = now()
    var pressed: [Double] = []
    var postedUnix: [Double] = []
    for _ in 0..<count {
        pressed.append(now())
        postedUnix.append(Date().timeIntervalSince1970)
        postKey(0, true); postKey(0, false)
        try await Task.sleep(nanoseconds: UInt64(gapMs * 1e6) + UInt64.random(in: 0..<17_000_000))
    }
    let elapsed = now() - began
    let scFps = Double(w.read { $0.frames } - startFrames) / max(0.001, elapsed)
    try await Task.sleep(nanoseconds: 1_000_000_000)
    try? await stream?.stopCapture()

    try? postedUnix.map { String(format: "%.6f", $0) }.joined(separator: "\n")
        .write(toFile: postedFile, atomically: true, encoding: .utf8)

    var late: [Double] = []
    let colours = w.read { $0.colours }
    for (n, at) in pressed.enumerated() {
        let next = n + 1 < pressed.count ? pressed[n + 1] : .infinity
        if let change = colours.first(where: { $0.at > at && $0.at < next && $0.kind != 0 }) {
            late.append((change.at - at) * 1000.0)
        }
    }
    late.sort()

    let heardRaw = (try? String(contentsOfFile: heardFile, encoding: .utf8)) ?? ""
    let heard = heardRaw.split(separator: "\n").compactMap { Double($0) }.filter { $0 >= (postedUnix.first ?? 0) - 0.002 }
    var heardMs: [Double] = []
    if heard.count == postedUnix.count {
        heardMs = zip(postedUnix, heard).map { ($1 - $0) * 1000.0 }.sorted()
    }

    var out: [String: Any] = [
        "found_block": foundBlock,
        "measured": late.count,
        "total": pressed.count,
        "sc_fps": scFps,
        "heard_count": heard.count,
        "samples_ms": late,
    ]
    if !late.isEmpty {
        out["p50_ms"] = percentile(late, 0.50)
        out["p95_ms"] = percentile(late, 0.95)
        out["max_ms"] = late.last!
    }
    if !heardMs.isEmpty {
        out["heard_p50_ms"] = percentile(heardMs, 0.50)
        out["heard_p95_ms"] = percentile(heardMs, 0.95)
    }
    printJson(out)

case "keys_only":
    // Fallback if ScreenCaptureKit cannot run: keys_only <count> <gap_ms> <posted_file>
    let count = Int(args[2])!
    let gapMs = number(3)
    let postedFile = args[4]
    var postedUnix: [Double] = []
    for _ in 0..<count {
        postedUnix.append(Date().timeIntervalSince1970)
        postKey(0, true); postKey(0, false)
        try await Task.sleep(nanoseconds: UInt64(gapMs * 1e6) + UInt64.random(in: 0..<17_000_000))
    }
    try await Task.sleep(nanoseconds: 1_000_000_000)
    try? postedUnix.map { String(format: "%.6f", $0) }.joined(separator: "\n")
        .write(toFile: postedFile, atomically: true, encoding: .utf8)
    printJson(["posted": postedUnix.count])

default:
    fail("usage: speed rights | window <pid> | place <pid> <x> <y> <w> <h> | front <pid> | click <x> <y> | behind <x> <y> <w> <h> <sec> | seen <pid> <count> <gap_ms> <heard> <posted> | keys_only <count> <gap_ms> <posted>")
}
