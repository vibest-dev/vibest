import Cocoa

// ax PID: every named control of the app, one JSON line each, in screen points
let app = AXUIElementCreateApplication(pid_t(CommandLine.arguments[1])!)
AXUIElementSetMessagingTimeout(app, 5)
func attr(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
  var v: CFTypeRef?
  return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
}
var seen = 0
func walk(_ e: AXUIElement, _ depth: Int) {
  seen += 1
  if seen > 4000 || depth > 90 { return }
  let names = ["AXTitle", "AXDescription", "AXValue"].compactMap { attr(e, $0) as? String }.filter { !$0.isEmpty }
  if let name = names.first {
    var p = CGPoint.zero
    var s = CGSize.zero
    if let v = attr(e, "AXPosition") { AXValueGetValue(v as! AXValue, .cgPoint, &p) }
    if let v = attr(e, "AXSize") { AXValueGetValue(v as! AXValue, .cgSize, &s) }
    let row: [String: Any] = ["role": attr(e, "AXRole") as? String ?? "", "name": String(name.prefix(200)), "on": (attr(e, "AXSelected") as? Bool ?? false) || (attr(e, "AXValue") as? NSNumber)?.intValue == 1, "x": p.x, "y": p.y, "w": s.width, "h": s.height]
    print(String(data: try! JSONSerialization.data(withJSONObject: row), encoding: .utf8)!)
  }
  for c in (attr(e, "AXChildren") as? [AXUIElement]) ?? [] { walk(c, depth + 1) }
}
walk(app, 0)
FileHandle.standardError.write("trusted \(AXIsProcessTrusted()) nodes \(seen)\n".data(using: .utf8)!)
