import AppKit
import Vision

// words <picture> <words>: the middle of the leftmost place where these words stand, in points of a picture with two pixels to
// the point.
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
guard let at = mode == "bottom"
    ? found.min(by: { $0.minY < $1.minY })
    : found.min(by: { $0.minX < $1.minX })
else { exit(1) }
print(Int(Double(at.midX) * Double(image.width) / 2), Int((1 - Double(at.midY)) * Double(image.height) / 2))
