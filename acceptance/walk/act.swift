// Drives macOS input, inspects windows and status items (AX + CoreGraphics + pixel diff), and runs Vision OCR.
// act screen | window <pid> | windows <pid> | bar-windows | status <pid> | diffbar <before> <after> <x> <y> <w> <h> | move x y | click x y [cmd] | type text | key code [cmd] [shift] [alt] | words picture
import ApplicationServices
import CoreGraphics
import Foundation
import ImageIO
import Vision

let args = Array(CommandLine.arguments.dropFirst())
let source = CGEventSource(stateID: .hidSystemState)
func number(_ at: Int) -> Double { Double(args[at])! }
func point(_ at: Int) -> CGPoint { CGPoint(x: number(at), y: number(at + 1)) }
func rest(_ ms: UInt32) { usleep(ms * 1000) }
let isWithCommand = args.last == "cmd"
func mouse(_ type: CGEventType, _ at: CGPoint) {
  let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: at, mouseButton: .left)!
  event.setIntegerValueField(.mouseEventClickState, value: 1)
  event.flags = isWithCommand ? .maskCommand : []
  event.post(tap: .cghidEventTap)
  rest(40)
}
func loadRgba(_ path: String) -> (Int, Int, [UInt8])? {
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
        let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
  let w = img.width
  let h = img.height
  var data = [UInt8](repeating: 0, count: w * h * 4)
  guard let ctx = CGContext(
    data: &data,
    width: w,
    height: h,
    bitsPerComponent: 8,
    bytesPerRow: w * 4,
    space: CGColorSpaceCreateDeviceRGB(),
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
  ) else { return nil }
  ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
  return (w, h, data)
}
switch args[0] {
case "screen":
  let b = CGDisplayBounds(CGMainDisplayID())
  print(b.origin.x, b.origin.y, b.size.width, b.size.height)
case "window":
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
  for one in all where one[kCGWindowOwnerPID as String] as? Int == Int(args[1]) && one[kCGWindowLayer as String] as? Int == 0 {
    let b = one[kCGWindowBounds as String] as! [String: Double]
    print(b["X"]!, b["Y"]!, b["Width"]!, b["Height"]!)
    break
  }
case "windows":
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
  for one in all where one[kCGWindowOwnerPID as String] as? Int == Int(args[1]) {
    let layer = one[kCGWindowLayer as String] as? Int ?? -1
    let b = one[kCGWindowBounds as String] as! [String: Double]
    let alpha = one[kCGWindowAlpha as String] as? Double ?? 1.0
    print(layer, b["X"]!, b["Y"]!, b["Width"]!, b["Height"]!, alpha)
  }
case "bar-windows":
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
  for one in all {
    let layer = one[kCGWindowLayer as String] as? Int ?? -1
    if layer < 20 { continue }
    let ownerPid = one[kCGWindowOwnerPID as String] as? Int ?? -1
    let owner = (one[kCGWindowOwnerName as String] as? String ?? "").replacingOccurrences(of: "\t", with: " ")
    let name = (one[kCGWindowName as String] as? String ?? "").replacingOccurrences(of: "\t", with: " ")
    let b = one[kCGWindowBounds as String] as! [String: Double]
    print("\(ownerPid)\t\(layer)\t\(b["X"]!)\t\(b["Y"]!)\t\(b["Width"]!)\t\(b["Height"]!)\t\(owner)\t\(name)")
  }
case "status":
  let pid = pid_t(Int32(args[1])!)
  let app = AXUIElementCreateApplication(pid)
  var extrasRef: CFTypeRef?
  if AXUIElementCopyAttributeValue(app, "AXExtrasMenuBar" as CFString, &extrasRef) == .success,
     let extras = extrasRef {
    var childrenRef: CFTypeRef?
    if AXUIElementCopyAttributeValue(extras as! AXUIElement, kAXChildrenAttribute as CFString, &childrenRef) == .success,
       let children = childrenRef as? [AXUIElement] {
      for child in children {
        var posRef: CFTypeRef?
        var sizeRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(child, kAXPositionAttribute as CFString, &posRef) == .success,
           AXUIElementCopyAttributeValue(child, kAXSizeAttribute as CFString, &sizeRef) == .success,
           let posVal = posRef, let sizeVal = sizeRef {
          var pos = CGPoint.zero
          var size = CGSize.zero
          AXValueGetValue(posVal as! AXValue, .cgPoint, &pos)
          AXValueGetValue(sizeVal as! AXValue, .cgSize, &size)
          if size.width > 4 && size.height > 4 {
            print("ax", pos.x, pos.y, size.width, size.height)
            exit(0)
          }
        }
      }
    }
  }
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
  for one in all {
    let layer = one[kCGWindowLayer as String] as? Int ?? -1
    if layer != 25 { continue }
    let ownerPid = one[kCGWindowOwnerPID as String] as? Int ?? -1
    let owner = (one[kCGWindowOwnerName as String] as? String ?? "").lowercased()
    let name = (one[kCGWindowName as String] as? String ?? "").lowercased()
    if ownerPid == Int(pid) || owner.contains("vibest") || name.contains("vibest") {
      let b = one[kCGWindowBounds as String] as! [String: Double]
      if b["Width"]! > 4 && b["Height"]! > 4 {
        print("cg", b["X"]!, b["Y"]!, b["Width"]!, b["Height"]!)
        exit(0)
      }
    }
  }
case "diffbar":
  guard let (w1, h1, a) = loadRgba(args[1]),
        let (w2, h2, b) = loadRgba(args[2]),
        w1 == w2 && h1 == h2 else { exit(0) }
  let rx = number(3), ry = number(4), rw = number(5), rh = number(6)
  var minX = w1, maxX = -1, minY = h1, maxY = -1
  var changed = 0
  for y in 0..<h1 {
    for x in 0..<w1 {
      let i = (y * w1 + x) * 4
      let d = abs(Int(a[i]) - Int(b[i])) + abs(Int(a[i + 1]) - Int(b[i + 1])) + abs(Int(a[i + 2]) - Int(b[i + 2]))
      if d > 45 {
        changed += 1
        if x < minX { minX = x }
        if x > maxX { maxX = x }
        if y < minY { minY = y }
        if y > maxY { maxY = y }
      }
    }
  }
  if changed >= 24 && maxX > minX && maxY > minY {
    let sx = Double(w1) / rw
    let sy = Double(h1) / rh
    print(
      "diff",
      rx + Double(minX) / sx,
      ry + Double(minY) / sy,
      Double(maxX - minX + 1) / sx,
      Double(maxY - minY + 1) / sy,
      changed
    )
  }
case "move": mouse(.mouseMoved, point(1))
case "click":
  mouse(.mouseMoved, point(1)); mouse(.leftMouseDown, point(1)); mouse(.leftMouseUp, point(1))
case "type":
  for unit in args[1].utf16 {
    for down in [true, false] {
      let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)!
      var units = [unit]
      event.keyboardSetUnicodeString(stringLength: 1, unicodeString: &units)
      event.flags = []
      event.post(tap: .cghidEventTap)
      rest(12)
    }
  }
case "key":
  var flags: CGEventFlags = []
  if args.contains("cmd") { flags.insert(.maskCommand) }
  if args.contains("shift") { flags.insert(.maskShift) }
  if args.contains("alt") { flags.insert(.maskAlternate) }
  for down in [true, false] {
    let event = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(Int(args[1])!), keyDown: down)!
    event.flags = flags
    event.post(tap: .cghidEventTap)
    rest(30)
  }
case "words":
  let ask = VNRecognizeTextRequest()
  ask.usesLanguageCorrection = false
  try VNImageRequestHandler(url: URL(fileURLWithPath: args[1])).perform([ask])
  for line in ask.results ?? [] {
    let (box, words) = (line.boundingBox, line.topCandidates(1).first?.string ?? "")
    print(box.midX, 1 - box.midY, words)
  }
default: exit(2)
}
rest(60)
