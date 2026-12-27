import AppKit
import Vision

// mac windows | see <picture> | qr <picture> | size <picture> | click <x> <y> | key <code>: what a person sees and points at on this Mac.
let args = CommandLine.arguments

func image(_ path: String) -> CGImage {
  let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil)!
  return CGImageSourceCreateImageAtIndex(source, 0, nil)!
}

switch args[1] {
case "windows":
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as! [[String: Any]]
  for each in all {
    let bounds = each[kCGWindowBounds as String] as! [String: Double]
    let row: [String: Any] = [
      "id": each[kCGWindowNumber as String]!, "pid": each[kCGWindowOwnerPID as String]!,
      "owner": each[kCGWindowOwnerName as String] ?? "", "title": each[kCGWindowName as String] ?? "",
      "x": bounds["X"]!, "y": bounds["Y"]!, "width": bounds["Width"]!, "height": bounds["Height"]!,
    ]
    print(String(data: try! JSONSerialization.data(withJSONObject: row, options: .sortedKeys), encoding: .utf8)!)
  }
case "see":
  let picture = image(args[2])
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = false
  try VNImageRequestHandler(cgImage: picture).perform([request])
  for found in request.results ?? [] {
    let box = found.boundingBox
    let x = Int(box.midX * Double(picture.width)), y = Int((1 - box.midY) * Double(picture.height))
    print("\(x)\t\(y)\t\(found.topCandidates(1)[0].string)")
  }
case "qr":
  let request = VNDetectBarcodesRequest()
  request.symbologies = [.qr]
  try VNImageRequestHandler(cgImage: image(args[2])).perform([request])
  for found in request.results ?? [] { print(found.payloadStringValue ?? "") }
case "size":
  let picture = image(args[2])
  print("\(picture.width) \(picture.height)")
case "click":
  let at = CGPoint(x: Double(args[2])!, y: Double(args[3])!)
  for type in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
    CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: at, mouseButton: .left)!.post(tap: .cghidEventTap)
    usleep(80_000)
  }
case "key":
  for down in [true, false] {
    CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(args[2])!, keyDown: down)!.post(tap: .cghidEventTap)
    usleep(80_000)
  }
default: exit(2)
}
