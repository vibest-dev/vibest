import CoreImage
import Foundation
let image = CIImage(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))!
let found = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!.features(in: image)
for case let code as CIQRCodeFeature in found { print(code.messageString ?? "") }
