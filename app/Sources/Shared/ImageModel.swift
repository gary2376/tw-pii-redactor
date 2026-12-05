import CoreGraphics
import SwiftUI

struct Page: Identifiable {
    let id = UUID()
    let data: Data
    /// 只放縮圖；全尺寸點陣圖只保留目前那一張。
    var thumbnail: CGImage?
    var downscaled = false
    var input: ImageInput?
    var boxes: [Box] = []
    var history: [[Box]] = []
    var coverAll = false
    var userChose = false
    var note = ""
    var error = ""
    var unreadable = false
    var working = true
}

@MainActor
final class ImageModel: ObservableObject {
    static let limit = 20
    @Published var pages: [Page] = []
    @Published var index = 0 {
        didSet { showCurrent() }
    }
    @Published private(set) var current: (id: UUID, image: LoadedImage)?
    /// 清除全部時加一；清除前開始的匯入不得再把圖片加回來。
    private(set) var generation = 0
    private var showing: Task<Void, Never>?

    /// 切換圖片時解碼目前這張；其他張只留原始檔案資料。
    func showCurrent() {
        showing?.cancel()
        guard let page else { current = nil; return }
        if current?.id == page.id { return }
        current = nil
        let (id, data) = (page.id, page.data)
        showing = Task {
            do {
                let loaded = try await Task.detached { try Redactor.load(data) }.value
                if !Task.isCancelled, self.page?.id == id { current = (id, loaded) }
            } catch {
                update(id) { $0.error = error.localizedDescription; $0.unreadable = true }
            }
        }
    }

    func clear() {
        generation += 1
        pages = []
        index = 0
    }
    private var queue: Task<Void, Never>?

    var page: Page? { pages.indices.contains(index) ? pages[index] : nil }

    func add(_ datas: [Data]) {
        for data in datas.prefix(max(0, Self.limit - pages.count)) {
            let page = Page(data: data)
            pages.append(page)
            // 一次只解碼、辨識一張（ADR 0012）。
            let previous = queue
            if pages.count == 1 { showCurrent() }
            queue = Task {
                await previous?.value
                await recognize(page.id)
            }
        }
    }

    private func update(_ id: UUID, _ change: (inout Page) -> Void) {
        if let i = pages.firstIndex(where: { $0.id == id }) { change(&pages[i]) }
    }

    private func recognize(_ id: UUID) async {
        guard let data = pages.first(where: { $0.id == id })?.data else { return }
        do {
            let loaded = try await Task.detached { try Redactor.load(data) }.value
            let thumbnail = await Task.detached { Redactor.thumbnail(data) }.value
            // 已移除的圖片不再跑辨識，免得後面的排隊空等。
            guard pages.contains(where: { $0.id == id }) else { return }
            update(id) { $0.thumbnail = thumbnail; $0.downscaled = loaded.downscaled }
            let input = try await Task.detached { try Recognizer.recognize(loaded.image) }.value
            update(id) { $0.input = input }
            try apply(id)
        } catch {
            update(id) { $0.error = "自動偵測失敗：\(error.localizedDescription)　仍可手動畫框。" }
        }
        update(id) { $0.working = false }
    }

    /// 依辨識結果重算建議框；手動框保留。
    private func apply(_ id: UUID) throws {
        guard let page = pages.first(where: { $0.id == id }), var input = page.input else { return }
        input.coverAll = page.coverAll
        input.userChose = page.userChose
        let result = try Engines.shared.get().image(input)
        update(id) {
            $0.boxes = result.boxes + $0.boxes.filter { $0.type == "manual" }
            $0.coverAll = result.coverAll
            let missed = input.failed.isEmpty ? "" : "\(input.failed.joined(separator: "、"))偵測沒有成功，請自行檢查並手動畫框。"
            $0.note = [missed, result.note].filter { !$0.isEmpty }.joined(separator: "\n")
            $0.history = []
        }
    }

    func setCoverAll(_ on: Bool) {
        guard let id = page?.id else { return }
        update(id) { $0.coverAll = on; $0.userChose = true }
        do { try apply(id) } catch { update(id) { $0.error = error.localizedDescription } }
    }

    private func edit(_ change: (inout [Box]) -> Void) {
        guard pages.indices.contains(index) else { return }
        pages[index].history.append(pages[index].boxes)
        change(&pages[index].boxes)
    }

    func addBox(_ rect: CGRect) {
        edit { $0.append(Box(rect: rect)) }
    }

    /// 點框：自動框切換是否遮蔽，手動框直接刪除。回傳是否點到框。
    @discardableResult
    func tap(_ point: CGPoint, slack: CGFloat) -> Bool {
        guard let boxes = page?.boxes else { return false }
        // 重疊時取最小的那個，才點得到裡面的框。
        let hit = boxes.filter { $0.rect.insetBy(dx: -slack, dy: -slack).contains(point) }
            .min { $0.width * $0.height < $1.width * $1.height }
        guard let hit else { return false }
        edit { boxes in
            guard let i = boxes.firstIndex(where: { $0.id == hit.id }) else { return }
            if boxes[i].type == "manual" { boxes.remove(at: i) } else { boxes[i].enabled.toggle() }
        }
        return true
    }

    func undo() {
        guard pages.indices.contains(index), let last = pages[index].history.popLast() else { return }
        pages[index].boxes = last
    }

    func removeCurrent() {
        guard pages.indices.contains(index) else { return }
        pages.remove(at: index)
        index = max(0, min(index, pages.count - 1))
    }
}
