import CoreGraphics
import Foundation
import JavaScriptCore

public struct Box: Codable, Identifiable, Equatable {
    public var id = UUID()
    public var x, y, width, height: Double
    public var type, label: String
    public var low = false
    public var enabled = true
    public var rect: CGRect { CGRect(x: x, y: y, width: width, height: height) }

    enum CodingKeys: String, CodingKey { case x, y, width, height, type, label, low }

    public init(rect: CGRect, type: String = "manual", label: String = "手動框") {
        (x, y, width, height) = (rect.minX, rect.minY, rect.width, rect.height)
        self.type = type
        self.label = label
    }
}

public struct Rect: Codable {
    public var x, y, width, height: Double
    public init(_ r: CGRect) { (x, y, width, height) = (r.minX, r.minY, r.width, r.height) }
}

public struct ImageInput: Encodable {
    public struct Char: Encodable { public var c: String; public var box: Rect }
    public struct Line: Encodable {
        public var text: String
        public var box: Rect
        public var confidence: Double
        public var chars: [Char]
    }
    public var width: Int
    public var height: Int
    public var lines: [Line]
    public var faces: [Rect]
    public var barcodes: [Rect]
    public var coverAll = false
    public var userChose = false
    /// 哪些偵測沒跑成功（要讓使用者知道，不可當成沒有）。不送進偵測規則。
    public var failed: [String] = []
}

public struct ImageAnalysis: Decodable {
    public var boxes: [Box]
    public var coverAll: Bool
    public var note: String
}

public struct ManualRule: Codable, Hashable {
    public var text: String
    public var category: String
    public init(text: String, category: String) { self.text = text; self.category = category }
}

public struct ManualCategory: Decodable, Hashable {
    public var value: String
    public var choice: String
}

public struct TextAnalysis: Decodable {
    public struct Item: Decodable, Identifiable {
        public var id, label, text: String
        public var selected: Bool
    }
    public var masked: String
    public var items: [Item]
    public var counts: [Int]
}

public struct EngineError: LocalizedError {
    public var errorDescription: String?
}

/// 共用偵測規則（shared/，打包成 pii.js）跑在 JavaScriptCore。任何例外都要丟出，不可當成「沒有個資」。
public final class Engine: @unchecked Sendable {
    private let context: JSContext
    private let lock = NSLock()

    public init(script: URL) throws {
        guard let context = JSContext() else { throw EngineError(errorDescription: "無法啟動偵測引擎") }
        self.context = context
        context.evaluateScript(try String(contentsOf: script, encoding: .utf8))
        if let error = context.exception { throw EngineError(errorDescription: "偵測規則載入失敗：\(error)") }
        guard context.objectForKeyedSubscript("pii")?.isObject == true else {
            throw EngineError(errorDescription: "偵測規則內容不完整")
        }
    }

    private func call<Output: Decodable>(_ name: String, _ arguments: [Any]) throws -> Output {
        lock.lock()
        defer { lock.unlock() }
        context.exception = nil
        let value = context.objectForKeyedSubscript("pii")?.invokeMethod(name, withArguments: arguments)
        if let error = context.exception { throw EngineError(errorDescription: "偵測失敗：\(error)") }
        guard let json = value?.toString(), let data = json.data(using: .utf8) else {
            throw EngineError(errorDescription: "偵測沒有回傳結果")
        }
        return try JSONDecoder().decode(Output.self, from: data)
    }

    private func encoded<T: Encodable>(_ value: T) throws -> String {
        String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
    }

    public func image(_ input: ImageInput) throws -> ImageAnalysis {
        try call("image", [try encoded(input)])
    }

    public func text(_ text: String, rules: [ManualRule] = [], off: Set<String> = [], blocks: Bool = false) throws -> TextAnalysis {
        struct Input: Encodable { var text: String; var rules: [ManualRule]; var off: [String]; var style: String }
        return try call("text", [try encoded(Input(text: text, rules: rules, off: Array(off), style: blocks ? "block" : "tag"))])
    }

    public func categories() throws -> [ManualCategory] {
        try call("categories", [])
    }
}
