import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

public struct LoadedImage {
    public let image: CGImage
    public let isPNG: Bool
    /// 原圖太大、輸出會縮小。
    public let downscaled: Bool
}

public enum Redactor {
    /// ponytail: 長邊上限固定值；長截圖放寬到 12000。分享延伸功能記憶體額度小，啟動時調低。
    public static var maxSide = 4096
    public static var maxLongScreenshotSide = 12000

    /// 解碼時套用方向並限制大小，之後的像素與座標都以這張為準。
    public static func load(_ data: Data) throws -> LoadedImage {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int else {
            throw EngineError(errorDescription: "無法讀取這張圖片")
        }
        let long = max(width, height)
        let short = max(1, min(width, height))
        let limit = Double(long) / Double(short) > 2.4 ? maxLongScreenshotSide : maxSide
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: min(long, limit),
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            throw EngineError(errorDescription: "無法解碼這張圖片")
        }
        return LoadedImage(image: image, isPNG: (CGImageSourceGetType(source) as String?) == UTType.png.identifier, downscaled: long > limit)
    }

    public static func thumbnail(_ data: Data) -> CGImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 200,
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }

    /// 畫成全新的點陣圖並塗實心黑框；不帶任何原檔 metadata。
    public static func render(_ image: CGImage, boxes: [Box], asPNG: Bool) throws -> Data {
        let width = image.width, height = image.height
        guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else {
            throw EngineError(errorDescription: "記憶體不足，無法輸出圖片")
        }
        context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        context.setShouldAntialias(false)
        context.setFillColor(CGColor(red: 0, green: 0, blue: 0, alpha: 1))
        for box in boxes where box.enabled {
            // CGContext 原點在左下；向外取整，邊緣不留原像素。
            let r = box.rect.integral
            context.fill(CGRect(x: r.minX, y: CGFloat(height) - r.maxY, width: r.width, height: r.height))
        }
        let output = NSMutableData()
        guard let result = context.makeImage(),
              let destination = CGImageDestinationCreateWithData(output, (asPNG ? UTType.png : UTType.jpeg).identifier as CFString, 1, nil) else {
            throw EngineError(errorDescription: "無法建立輸出圖片")
        }
        CGImageDestinationAddImage(destination, result, [kCGImageDestinationLossyCompressionQuality: 0.92] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw EngineError(errorDescription: "圖片編碼失敗") }
        return output as Data
    }
}
