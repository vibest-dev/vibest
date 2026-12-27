import Cocoa

// pt win                          id x y w h of the Herdr window
// pt path STEP...                 STEP: x,y,glideMs,holdMs (screen points) | down | up | rdown | rup
// pt key CODE [cmd]
func post(_ type: CGEventType, _ p: CGPoint, _ button: CGMouseButton = .left) {
  CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: p, mouseButton: button)?.post(tap: .cghidEventTap)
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
      let steps = max(1, Int(n[2] / 12))
      let from = at
      for i in 1...steps {
        let t = Double(i) / Double(steps)
        at = CGPoint(x: from.x + (n[0] - from.x) * t, y: from.y + (n[1] - from.y) * t)
        post(held ? .leftMouseDragged : .mouseMoved, at)
        usleep(12000)
      }
      usleep(UInt32(n[3] * 1000))
    }
  }
case "scroll":
  var left = Int32(args[1])!
  while left != 0 {
    let part = max(-60, min(60, left))
    CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: part, wheel2: 0, wheel3: 0)?.post(tap: .cghidEventTap)
    left -= part
    usleep(20000)
  }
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
default: exit(1)
}
