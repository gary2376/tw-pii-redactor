import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

private enum Screen: Hashable {
    case images
    case text(String)
}

struct HomeView: View {
    @StateObject private var images = ImageModel()
    @State private var path: [Screen] = []
    @State private var picked: [PhotosPickerItem] = []
    @State private var failure = ""

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(spacing: 12) {
                    Text("個資只在這支手機上處理，不上傳、不登入。")
                        .font(.subheadline).foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)

                    PhotosPicker(selection: $picked, maxSelectionCount: ImageModel.limit, matching: .images) {
                        card("選截圖或照片", "自動標出個資與人臉，可一次選多張", "photo.on.rectangle.angled")
                    }
                    Button { path.append(.text("")) } label: {
                        card("遮蔽文字", "貼上對話、訂單內容，複製遮好的版本", "text.badge.checkmark")
                    }
                    // 系統的貼上按鈕：使用者按了才讀剪貼簿，不跳權限詢問。
                    HStack {
                        Text("剪貼簿裡的圖片或文字").font(.subheadline)
                        Spacer()
                        PasteButton(supportedContentTypes: [.image, .plainText]) { providers in paste(providers) }
                    }
                    .padding()
                    .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 14))

                    if !images.pages.isEmpty {
                        Button("回到處理中的 \(images.pages.count) 張圖片") { path.append(.images) }
                        Button("清除全部圖片", role: .destructive) { images.clear() }
                    }
                    if !failure.isEmpty { Text(failure).foregroundStyle(.red) }

                    VStack(alignment: .leading, spacing: 6) {
                        Label("更快的方法", systemImage: "bolt").font(.headline)
                        Text("在「照片」或其他 App 看到截圖時，按分享 →「你看不到」，打碼後直接複製或分享。")
                        Text("這是輔助工具，不保證找出所有個資。分享前請自己再看一遍。")
                    }
                    .font(.footnote).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 12)
                }
                .buttonStyle(.plain)
                .padding()
            }
            .navigationTitle("你看不到")
            .navigationDestination(for: Screen.self) { screen in
                switch screen {
                case .images: ImageEditorView(model: images)
                case .text(let text): TextRedactView(text: text)
                }
            }
        }
        .onChange(of: picked) { load(picked) }
        #if DEBUG
        .onAppear { loadDemo() }
        #endif
    }

    private func card(_ title: String, _ detail: String, _ symbol: String) -> some View {
        HStack(spacing: 14) {
            Image(systemName: symbol).font(.title).foregroundStyle(.tint).frame(width: 44)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.headline)
                Text(detail).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.leading)
            }
            Spacer()
            Image(systemName: "chevron.right").foregroundStyle(.tertiary)
        }
        .padding()
        .frame(maxWidth: .infinity)
        .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 14))
        .contentShape(Rectangle())
    }

    private func open(_ datas: [Data]) {
        let first = images.pages.count
        images.add(datas)
        guard images.pages.count > first else {
            failure = "最多 \(ImageModel.limit) 張，請先清除。"
            return
        }
        images.index = first
        if path.last != .images { path.append(.images) }
    }

    private func load(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        picked = []
        let generation = images.generation
        Task {
            var datas: [Data] = []
            for item in items {
                if let data = try? await item.loadTransferable(type: Data.self) { datas.append(data) }
            }
            guard generation == images.generation else { return }
            failure = datas.count < items.count ? "有 \(items.count - datas.count) 張讀不到（可能還在 iCloud）。" : ""
            if !datas.isEmpty { open(datas) }
        }
    }

    private func paste(_ providers: [NSItemProvider]) {
        guard let provider = providers.first else { return }
        if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
            _ = provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, _ in
                Task { @MainActor in
                    if let data { open([data]) } else { failure = "貼上的圖片讀不到。" }
                }
            }
        } else {
            _ = provider.loadObject(ofClass: String.self) { text, _ in
                Task { @MainActor in
                    if let text { path.append(.text(text)) } else { failure = "貼上的文字讀不到。" }
                }
            }
        }
    }

    #if DEBUG
    /// 模擬器自動檢查用：-demoImage <檔案路徑> 或 -demoText <文字>。只在 Debug 版。
    private func loadDemo() {
        guard path.isEmpty, images.pages.isEmpty else { return }
        let defaults = UserDefaults.standard
        if let file = defaults.string(forKey: "demoImage"), let data = FileManager.default.contents(atPath: file) { open([data]) }
        if let text = defaults.string(forKey: "demoText") { path.append(.text(text.replacingOccurrences(of: "|", with: "\n"))) }
    }
    #endif
}
