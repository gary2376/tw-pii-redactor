// 分享延伸功能：在「照片」、LINE 等 App 按分享就能打碼，不用先開 App。
import SwiftUI
import UIKit
import UniformTypeIdentifiers

@objc(ShareViewController)
final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        Redactor.maxSide = 3000
        Redactor.maxLongScreenshotSide = 8000
        Exported.removeLeftovers()
        let providers = (extensionContext?.inputItems as? [NSExtensionItem])?.flatMap { $0.attachments ?? [] } ?? []
        let root = ShareRoot(providers: providers) { [weak self] in
            self?.extensionContext?.completeRequest(returningItems: nil)
        }
        let host = UIHostingController(rootView: root)
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
    }
}

private struct ShareRoot: View {
    let providers: [NSItemProvider]
    let close: () -> Void
    @StateObject private var images = ImageModel()
    @State private var text: String?
    @State private var failure = ""
    @State private var loading = true

    var body: some View {
        NavigationStack {
            Group {
                if loading {
                    ProgressView()
                } else if !images.pages.isEmpty {
                    ImageEditorView(model: images)
                } else if let text {
                    TextRedactView(text: text)
                } else {
                    Text(failure.isEmpty ? "沒有可處理的圖片或文字。" : failure).padding()
                }
            }
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("關閉", action: close) } }
        }
        .task { await load() }
    }

    private func load() async {
        var datas: [Data] = []
        // ponytail: 分享延伸功能記憶體額度小，一次最多收 5 張（Info.plist 同步限制）。
        for provider in providers.prefix(5) where provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
            if let data = await data(provider) { datas.append(data) } else { failure = "圖片讀不到。" }
        }
        if datas.isEmpty, let provider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) }) {
            text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String
        }
        images.add(datas)
        loading = false
    }

    private func data(_ provider: NSItemProvider) async -> Data? {
        await withCheckedContinuation { continuation in
            _ = provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, _ in
                continuation.resume(returning: data)
            }
        }
    }
}
