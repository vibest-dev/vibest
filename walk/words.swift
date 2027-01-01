import AppKit
import Vision

// words <picture> <words> [left|top|bottom|right] [box]
// The middle of the chosen place, in points of a picture with two pixels to the point.
// box also prints the place as x y w h, origin at the top left.
let file = URL(fileURLWithPath: CommandLine.arguments[1]) as CFURL
let words = CommandLine.arguments[2]
let image = CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithURL(file, nil)!, 0, nil)!
let request = VNRecognizeTextRequest()
request.usesLanguageCorrection = false
try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
var found: [CGRect] = []
for line in request.results ?? [] {
    guard let text = line.topCandidates(1).first, let range = text.string.range(of: words) else { continue }
    let part = try? text.boundingBox(for: range)
    found.append(part?.boundingBox ?? line.boundingBox)
}
let mode = CommandLine.arguments.count > 3 ? CommandLine.arguments[3] : "left"
let wantBox = CommandLine.arguments.count > 4 && CommandLine.arguments[4] == "box"
guard let at: CGRect = {
    switch mode {
    case "bottom": return found.min { $0.minY < $1.minY }
    case "top": return found.max { $0.maxY < $1.maxY }
    case "right": return found.max { $0.maxX < $1.maxX }
    default: return found.min { $0.minX < $1.minX }
    }
}() else { exit(1) }

func pts(_ part: CGFloat, _ whole: Int) -> Int {
    Int((Double(part) * Double(whole) / 2).rounded())
}

let midX = pts(at.midX, image.width)
let midY = pts(1 - at.midY, image.height)
if wantBox {
    let w = pts(at.width, image.width)
    let h = pts(at.height, image.height)
    let x = pts(at.minX, image.width)
    let y = pts(1 - at.maxY, image.height)
    print(midX, midY, x, y, w, h)
} else {
    print(midX, midY)
}
