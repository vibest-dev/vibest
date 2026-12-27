import AppKit
import Vision

// mac windows | see <picture> | qr <picture> <times larger> [white around it] | size <picture> | click <x> <y> | key <code>: what a person sees and points at on this Mac.
let args = CommandLine.arguments

func image(_ path: String) -> CGImage {
  let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil)!
  return CGImageSourceCreateImageAtIndex(source, 0, nil)!
}

func canvas(_ width: Int, _ height: Int) -> CGContext {
  let made = CGContext(
    data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
    space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  made.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
  made.fill(CGRect(x: 0, y: 0, width: width, height: height))
  return made
}

func larger(_ picture: CGImage, _ times: Int) -> CGImage {
  let into = canvas(picture.width * times, picture.height * times)
  into.interpolationQuality = .high
  into.draw(picture, in: CGRect(x: 0, y: 0, width: into.width, height: into.height))
  return into.makeImage()!
}

// The code of a dark window with more white around it than the terminal gave it.
func withMargin(_ picture: CGImage) -> CGImage? {
  let read = canvas(picture.width, picture.height)
  read.draw(picture, in: CGRect(x: 0, y: 0, width: picture.width, height: picture.height))
  let bytes = read.data!.assumingMemoryBound(to: UInt8.self)
  let white = { (x: Int, y: Int) in (0..<3).allSatisfy { bytes[(y * picture.width + x) * 4 + $0] > 244 } }
  for y in 30..<picture.height {
    guard let left = (0..<20).first(where: { white($0, y) }) else { continue }
    var right = left, bottom = y
    while right + 1 < picture.width, white(right + 1, y) { right += 1 }
    if right - left < 200 { continue }
    while bottom + 1 < picture.height, white(left + 2, bottom + 1) { bottom += 1 }
    let code = picture.cropping(to: CGRect(x: left, y: y, width: right - left + 1, height: bottom - y + 1))!
    let into = canvas(code.width + 60, code.height + 60)
    into.draw(code, in: CGRect(x: 30, y: 30, width: code.width, height: code.height))
    return into.makeImage()
  }
  return nil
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
  let taken = image(args[2])
  guard let picture = args.count > 4 ? withMargin(taken) : taken else { exit(1) }
  let request = VNDetectBarcodesRequest()
  request.symbologies = [.qr]
  try VNImageRequestHandler(cgImage: larger(picture, Int(args[3])!)).perform([request])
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
