import AppKit

let a = NSBitmapImageRep(data: try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))!
let b = NSBitmapImageRep(data: try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[2])))!
if a.pixelsWide != b.pixelsWide || a.pixelsHigh != b.pixelsHigh {
    print("size \(a.pixelsWide)x\(a.pixelsHigh) vs \(b.pixelsWide)x\(b.pixelsHigh)")
}
let w = min(a.pixelsWide, b.pixelsWide)
let h = min(a.pixelsHigh, b.pixelsHigh)
var n = 0
var samples = 0
for y in stride(from: 0, to: h, by: 2) {
    for x in stride(from: 0, to: w, by: 2) {
        samples += 1
        if a.colorAt(x: x, y: y) != b.colorAt(x: x, y: y) { n += 1 }
    }
}
print("differ \(n) of \(samples)")
