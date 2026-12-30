// Real macOS events and Accessibility/OCR readers for the live-pages walk.
// act window <pid> | state <pid> [x y w h] | move x y | click x y [cmd] | drag x y x y ... | wheel x y dy times | type text | key code [cmd] [shift] [alt] | words picture
import ApplicationServices
import CoreGraphics
import Foundation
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
  // Without this the Command key of one event stays down for the next.
  event.flags = isWithCommand ? .maskCommand : []
  event.post(tap: .cghidEventTap)
  rest(40)
}
func axAttr(_ el: AXUIElement, _ name: String) -> AnyObject? {
  var value: CFTypeRef?
  return AXUIElementCopyAttributeValue(el, name as CFString, &value) == .success ? value : nil
}
func axRect(_ el: AXUIElement) -> CGRect? {
  var pos = CGPoint.zero
  var size = CGSize.zero
  guard
    let posVal = axAttr(el, kAXPositionAttribute),
    let sizeVal = axAttr(el, kAXSizeAttribute),
    CFGetTypeID(posVal) == AXValueGetTypeID(),
    CFGetTypeID(sizeVal) == AXValueGetTypeID(),
    AXValueGetValue(unsafeBitCast(posVal, to: AXValue.self), .cgPoint, &pos),
    AXValueGetValue(unsafeBitCast(sizeVal, to: AXValue.self), .cgSize, &size),
    size.width > 0 && size.height > 0
  else { return nil }
  return CGRect(origin: pos, size: size)
}
switch args[0] {
case "window":
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
  for one in all where one[kCGWindowOwnerPID as String] as? Int == Int(args[1]) && one[kCGWindowLayer as String] as? Int == 0 {
    let b = one[kCGWindowBounds as String] as! [String: Double]
    print(b["X"]!, b["Y"]!, b["Width"]!, b["Height"]!)
    break
  }
case "state":
  let pid = pid_t(Int(args[1])!)
  let target: CGRect? = args.count >= 6
    ? CGRect(x: number(2), y: number(3), width: number(4), height: number(5))
    : nil
  let app = AXUIElementCreateApplication(pid)
  _ = AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
  let textAttrs = [kAXTitleAttribute, kAXValueAttribute, kAXDescriptionAttribute]
  var queue: [AXUIElement] = []
  if let windows = axAttr(app, kAXWindowsAttribute) as? [AXUIElement] {
    queue.append(contentsOf: windows)
  }
  var fallback: String? = nil
  var seen = 0
  var idx = 0
  while idx < queue.count && seen < 4000 {
    let el = queue[idx]
    idx += 1
    seen += 1
    if let hidden = axAttr(el, kAXHiddenAttribute) as? Bool, hidden { continue }
    let box = axRect(el)
    let inTarget = target == nil || (box != nil && target!.intersects(box!))
    for key in textAttrs {
      if let text = axAttr(el, key) as? String, text.hasPrefix("STATE ") {
        let singleLine = text.replacingOccurrences(of: "\n", with: " ")
        if inTarget {
          print(singleLine)
          exit(0)
        }
        if fallback == nil { fallback = singleLine }
      }
    }
    if let children = axAttr(el, kAXChildrenAttribute) as? [AXUIElement], !children.isEmpty {
      queue.append(contentsOf: children)
    } else if let contents = axAttr(el, "AXContents") as? [AXUIElement], !contents.isEmpty {
      queue.append(contentsOf: contents)
    }
  }
  if let fallback {
    print(fallback)
  }
  exit(0)
case "move": mouse(.mouseMoved, point(1))
case "click":
  mouse(.mouseMoved, point(1)); mouse(.leftMouseDown, point(1)); mouse(.leftMouseUp, point(1))
case "drag":
  mouse(.mouseMoved, point(1)); mouse(.leftMouseDown, point(1))
  var at = point(1)
  for i in stride(from: 3, to: args.count - 1, by: 2) {
    let to = point(i)
    for step in 1...12 {
      mouse(.leftMouseDragged, CGPoint(x: at.x + (to.x - at.x) * Double(step) / 12, y: at.y + (to.y - at.y) * Double(step) / 12))
    }
    at = to
  }
  mouse(.leftMouseUp, at)
case "wheel":
  mouse(.mouseMoved, point(1))
  for _ in 0..<Int(args[4])! {
    CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 1, wheel1: Int32(number(3)), wheel2: 0, wheel3: 0)!
      .post(tap: .cghidEventTap)
    rest(16)
  }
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
  // Every line with its middle, from 0 to 1 from the top left.
  for line in ask.results ?? [] {
    let (box, words) = (line.boundingBox, line.topCandidates(1).first?.string ?? "")
    print(box.midX, 1 - box.midY, words)
  }
default: exit(2)
}
rest(60)
