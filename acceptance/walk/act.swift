// The hand of a person: real macOS events reaching native windows, plus window bounds and Vision OCR.
// act screen | window <pid> | move x y | click x y [cmd] | drag x y x y ... | drag-snap x0 y0 x1 y1 png1 x2 y2 png2 | wheel x y dy times | type text | key code [cmd] [shift] [alt] | words picture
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
  event.flags = isWithCommand ? .maskCommand : []
  event.post(tap: .cghidEventTap)
  rest(40)
}
func capture(_ path: String) {
  let p = Process()
  p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
  p.arguments = ["-x", path]
  try! p.run()
  p.waitUntilExit()
  if p.terminationStatus != 0 {
    fputs("screencapture failed for \(path)\n", stderr)
    exit(1)
  }
}
func dragSegment(_ from: CGPoint, _ to: CGPoint) {
  for step in 1...12 {
    let f = Double(step) / 12.0
    mouse(.leftMouseDragged, CGPoint(x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f))
  }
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
case "move": mouse(.mouseMoved, point(1))
case "click":
  mouse(.mouseMoved, point(1)); mouse(.leftMouseDown, point(1)); mouse(.leftMouseUp, point(1))
case "drag":
  mouse(.mouseMoved, point(1)); mouse(.leftMouseDown, point(1))
  var at = point(1)
  for i in stride(from: 3, to: args.count - 1, by: 2) {
    let to = point(i)
    dragSegment(at, to)
    at = to
  }
  mouse(.leftMouseUp, at)
case "drag-snap":
  let p0 = point(1)
  let p1 = point(3)
  let png1 = args[5]
  let p2 = point(6)
  let png2 = args[8]
  mouse(.mouseMoved, p0)
  rest(120)
  mouse(.leftMouseDown, p0)
  rest(120)
  dragSegment(p0, p1)
  rest(600)
  capture(png1)
  dragSegment(p1, p2)
  rest(600)
  capture(png2)
  rest(120)
  mouse(.leftMouseUp, p2)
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
  for line in ask.results ?? [] {
    let (box, words) = (line.boundingBox, line.topCandidates(1).first?.string ?? "")
    print(box.midX, 1 - box.midY, words)
  }
default: exit(2)
}
rest(60)
