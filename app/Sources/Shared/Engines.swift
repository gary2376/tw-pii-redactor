import Foundation

enum Engines {
    /// 載入失敗就讓畫面顯示錯誤，不可默默略過偵測。
    static let shared: Result<Engine, Error> = Result {
        guard let script = Bundle.main.url(forResource: "pii", withExtension: "js") else {
            throw EngineError(errorDescription: "找不到偵測規則（pii.js）。請先執行 npm run build:app 再重新建置。")
        }
        return try Engine(script: script)
    }
}
