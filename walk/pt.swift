import Cocoa

func post(_ type: CGEventType, _ p: CGPoint, _ button: CGMouseButton = .left, clickCount: Int64 = 1) {
  guard let ev = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: p, mouseButton: button) else {
    return
  }
  ev.setIntegerValueField(.mouseEventClickState, value: clickCount)
  ev.post(tap: .cghidEventTap)
}

func glide(to target: CGPoint, ms: Double = 160, holdMs: Double = 220, held: Bool = false) {
  var at = CGEvent(source: nil)?.location ?? .zero
  let steps = max(1, Int(ms / 12))
  let from = at
  for i in 1...steps {
    let t = Double(i) / Double(steps)
    at = CGPoint(x: from.x + (target.x - from.x) * t, y: from.y + (target.y - from.y) * t)
    post(held ? .leftMouseDragged : .mouseMoved, at)
    usleep(12000)
  }
  usleep(UInt32(holdMs * 1000))
}

let args = Array(CommandLine.arguments.dropFirst())
switch args.first ?? "" {
case "win":
  let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  let wins = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] ?? []
  for w in wins {
    let owner = String(describing: w[kCGWindowOwnerName as String] ?? "")
    guard owner.lowercased().contains("herdr"), let b = w[kCGWindowBounds as String] as? [String: Any] else { continue }
    let n = { (k: String) in Int((b[k] as? NSNumber)?.doubleValue ?? 0) }
    if n("Height") < 200 { continue }
    print("\(w[kCGWindowNumber as String] ?? 0) \(n("X")) \(n("Y")) \(n("Width")) \(n("Height")) \(w[kCGWindowOwnerPID as String] ?? 0)")
    break
  }
case "path":
  var at = CGEvent(source: nil)?.location ?? .zero
  var held = false
  for step in args.dropFirst() {
    switch step {
    case "down": post(.leftMouseDown, at); held = true; usleep(60000)
    case "up": post(.leftMouseUp, at); held = false; usleep(60000)
    case "rdown": post(.rightMouseDown, at, .right); usleep(60000)
    case "rup": post(.rightMouseUp, at, .right); usleep(60000)
    default:
      let n = step.split(separator: ",").map { Double($0)! }
      at = CGPoint(x: n[0], y: n[1])
      glide(to: at, ms: n[2], holdMs: n[3], held: held)
    }
  }
case "double":
  guard args.count >= 3, let x = Double(args[1]), let y = Double(args[2]) else { exit(1) }
  let p = CGPoint(x: x, y: y)
  glide(to: p, ms: 140, holdMs: 220)
  post(.leftMouseDown, p, .left, clickCount: 1)
  usleep(40000)
  post(.leftMouseUp, p, .left, clickCount: 1)
  usleep(80000)
  post(.leftMouseDown, p, .left, clickCount: 2)
  usleep(40000)
  post(.leftMouseUp, p, .left, clickCount: 2)
case "where":
  let p = CGEvent(source: nil)?.location ?? .zero
  print(p.x, p.y)
case "screen":
  let b = CGDisplayBounds(CGMainDisplayID())
  print(Int(b.width), Int(b.height))
case "mode":
  let all = (CGDisplayCopyAllDisplayModes(CGMainDisplayID(), nil) as? [CGDisplayMode]) ?? []
  print(all.map { "\($0.width)x\($0.height)" }.joined(separator: " "))
  if let best = all.filter({ $0.width >= 1440 && $0.height >= 860 }).min(by: { $0.width * $0.height < $1.width * $1.height }) {
    var config: CGDisplayConfigRef?
    CGBeginDisplayConfiguration(&config)
    CGConfigureDisplayWithDisplayMode(config, CGMainDisplayID(), best, nil)
    print("set \(best.width)x\(best.height)", CGCompleteDisplayConfiguration(config, .permanently).rawValue)
  }
case "key":
  let code = CGKeyCode(Int(args[1])!)
  for down in [true, false] {
    let e = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)
    if args.count > 2 { e?.flags = .maskCommand }
    e?.post(tap: .cghidEventTap)
    usleep(40000)
  }
case "type":
  let text = args.dropFirst().joined(separator: " ")
  let pb = NSPasteboard.general
  pb.clearContents()
  pb.setString(text, forType: .string)
  usleep(40000)
  for down in [true, false] {
    let e = CGEvent(keyboardEventSource: nil, virtualKey: 9, keyDown: down)
    e?.flags = .maskCommand
    e?.post(tap: .cghidEventTap)
    usleep(40000)
  }
case "scroll":
  guard args.count >= 4, let x = Double(args[1]), let y = Double(args[2]), let ticks = Int32(args[3]) else { exit(1) }
  glide(to: CGPoint(x: x, y: y), ms: 120, holdMs: 120)
  for _ in 0..<abs(ticks) {
    let delta: Int32 = ticks > 0 ? -3 : 3
    if let e = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: delta, wheel2: 0, wheel3: 0) {
      e.post(tap: .cghidEventTap)
    }
    usleep(40000)
  }
default:
  exit(1)
}
