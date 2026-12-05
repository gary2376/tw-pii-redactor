import Photos
import SwiftUI

struct Exported: Identifiable {
    let id = UUID()
    let data: Data
    let isPNG: Bool
    let url: URL

    private static func file(_ ext: String) -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("masked.\(ext)")
    }

    /// 上次被系統中止時沒刪到的成品。
    static func removeLeftovers() {
        for ext in ["png", "jpg"] { try? FileManager.default.removeItem(at: file(ext)) }
    }

    init(data: Data, isPNG: Bool) throws {
        self.data = data
        self.isPNG = isPNG
        // 檔名固定，不沿用原檔名（原檔名可能含個資）；每次覆蓋，不累積舊檔。
        url = Self.file(isPNG ? "png" : "jpg")
        try data.write(to: url, options: [.atomic, .completeFileProtection])
    }
}

struct ExportSheet: View {
    let exported: Exported
    @Environment(\.dismiss) private var dismiss
    @State private var message = ""

    var body: some View {
        NavigationStack {
            VStack(spacing: 14) {
                if let image = try? Redactor.load(exported.data).image {
                    Image(decorative: image, scale: 1).resizable().scaledToFit()
                }
                ShareLink(item: exported.url) { Label("分享", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                Button { save() } label: { Label("存到照片", systemImage: "photo.badge.plus").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                Button {
                    Clipboard.copy(image: exported.data, isPNG: exported.isPNG)
                    message = "已複製，可直接貼到聊天。"
                } label: { Label("複製圖片", systemImage: "doc.on.doc").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                Text(message.isEmpty ? "原圖不會被修改。" : message).font(.footnote).foregroundStyle(.secondary)
            }
            .controlSize(.large)
            .padding()
            .navigationTitle("打碼完成")
            .inlineTitle()
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("關閉") { dismiss() } } }
        }
        .onDisappear { try? FileManager.default.removeItem(at: exported.url) }
    }

    private func save() {
        let data = exported.data
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                DispatchQueue.main.async { message = "沒有「加入照片」權限。請到設定開啟，或改用分享。" }
                return
            }
            PHPhotoLibrary.shared().performChanges {
                PHAssetCreationRequest.forAsset().addResource(with: .photo, data: data, options: nil)
            } completionHandler: { ok, error in
                DispatchQueue.main.async { message = ok ? "已存到照片（有開 iCloud 照片的話會同步）。" : "儲存失敗：\(error?.localizedDescription ?? "")" }
            }
        }
    }
}
