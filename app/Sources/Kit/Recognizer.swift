import CoreGraphics
import Foundation
import Vision

/// Apple Vision：文字（含逐字框）、人臉、條碼。全部在裝置上執行。座標一律是原圖像素、左上角原點。
public enum Recognizer {
    public static func recognize(_ image: CGImage) throws -> ImageInput {
        var input = ImageInput(width: image.width, height: image.height, lines: [], faces: [], barcodes: [])
        // 長截圖整張送進去字會被縮到讀不到，所以切成重疊的段落分開讀。
        for tile in tiles(width: image.width, height: image.height) {
            guard let part = image.cropping(to: tile) else { throw EngineError(errorDescription: "圖片切割失敗") }
            let text = VNRecognizeTextRequest()
            text.recognitionLevel = .accurate
            text.recognitionLanguages = ["zh-Hant", "en-US"]
            text.usesLanguageCorrection = false
            let faces = VNDetectFaceRectanglesRequest()
            let barcodes = VNDetectBarcodesRequest()
            #if targetEnvironment(simulator)
            // 模擬器沒有神經網路引擎，不指定 CPU 會是「Could not create inference context」。
            for request in [text, faces, barcodes] as [VNRequest] { request.usesCPUOnly = true }
            #endif
            // 分開執行：人臉或條碼失敗不能連文字一起丟掉。文字失敗則整張視為失敗。
            let handler = VNImageRequestHandler(cgImage: part, options: [:])
            try handler.perform([text])
            for (name, request) in [("人臉", faces as VNRequest), ("條碼", barcodes as VNRequest)] {
                do { try handler.perform([request]) } catch {
                    if !input.failed.contains(name) { input.failed.append(name) }
                }
            }

            func pixels(_ normalized: CGRect) -> CGRect {
                CGRect(x: tile.minX + normalized.minX * tile.width,
                       y: tile.minY + (1 - normalized.maxY) * tile.height,
                       width: normalized.width * tile.width,
                       height: normalized.height * tile.height)
            }

            for observation in text.results ?? [] {
                guard let best = observation.topCandidates(1).first else { continue }
                let line = pixels(observation.boundingBox)
                let string = best.string
                var chars: [ImageInput.Char] = []
                var index = string.startIndex
                while index < string.endIndex {
                    let next = string.index(after: index)
                    // 量不到單字框時退回整行框：多遮，不漏遮。
                    let box = (try? best.boundingBox(for: index..<next))?.boundingBox
                    chars.append(.init(c: String(string[index..<next]), box: Rect(box.map(pixels) ?? line)))
                    index = next
                }
                add(.init(text: string, box: Rect(line), confidence: Double(best.confidence), chars: chars), to: &input.lines)
            }
            for face in faces.results ?? [] { addUnique(pixels(face.boundingBox), to: &input.faces) }
            for code in barcodes.results ?? [] { addUnique(pixels(code.boundingBox), to: &input.barcodes) }
        }
        return input
    }

    static func tiles(width: Int, height: Int) -> [CGRect] {
        let full = CGRect(x: 0, y: 0, width: width, height: height)
        guard Double(height) > Double(width) * 2.4 else { return [full] }
        let size = width * 2
        let step = size * 4 / 5
        var tiles: [CGRect] = []
        var top = 0
        while true {
            let start = min(top, height - size)
            tiles.append(CGRect(x: 0, y: start, width: width, height: size))
            if start + size >= height { return tiles }
            top += step
        }
    }

    private static func overlap(_ a: Rect, _ b: Rect) -> Double {
        let left = CGRect(x: a.x, y: a.y, width: a.width, height: a.height)
        let right = CGRect(x: b.x, y: b.y, width: b.width, height: b.height)
        let shared = left.intersection(right)
        if shared.isNull { return 0 }
        let smaller = min(left.width * left.height, right.width * right.height)
        return smaller > 0 ? shared.width * shared.height / smaller : 0
    }

    /// 重疊區會讀到兩次；保留字比較多的那一次。
    private static func add(_ line: ImageInput.Line, to lines: inout [ImageInput.Line]) {
        if let same = lines.firstIndex(where: { overlap($0.box, line.box) > 0.7 }) {
            if line.text.count > lines[same].text.count { lines[same] = line }
        } else {
            lines.append(line)
        }
    }

    private static func addUnique(_ rect: CGRect, to rects: inout [Rect]) {
        // 分段邊界上的半張臉／半個條碼要跟完整的那次聯集，不能只留先讀到的小框。
        if let i = rects.firstIndex(where: { overlap($0, Rect(rect)) > 0.7 }) {
            let old = rects[i]
            rects[i] = Rect(rect.union(CGRect(x: old.x, y: old.y, width: old.width, height: old.height)))
        } else {
            rects.append(Rect(rect))
        }
    }
}
