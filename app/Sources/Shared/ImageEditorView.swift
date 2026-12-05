import SwiftUI

struct ImageEditorView: View {
    @ObservedObject var model: ImageModel
    @State private var preview = false
    @State private var zoom: CGFloat = 1
    @State private var zoomStart: CGFloat?
    @State private var panning = false
    @State private var draft: CGRect?
    @State private var confirming = false
    @State private var exported: Exported?
    @State private var failure = ""

    var body: some View {
        VStack(spacing: 8) {
            if let page = model.page {
                status(page)
                canvas(page)
                if model.pages.count > 1 { strip }
                controls(page)
            } else {
                Text("沒有圖片").foregroundStyle(.secondary).frame(maxHeight: .infinity)
            }
        }
        .padding(.horizontal)
        .padding(.bottom, 8)
        .navigationTitle(model.pages.count > 1 ? "圖片 \(model.index + 1)／\(model.pages.count)" : "圖片打碼")
        .inlineTitle()
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("完成") { confirming = true }
                    .disabled(!(model.page?.boxes.contains { $0.enabled } ?? false) || (model.page?.working ?? true))
                    .accessibilityIdentifier("done")
            }
        }
        .onChange(of: model.index) { zoom = 1; panning = false; draft = nil }
        .alert("匯出前請確認", isPresented: $confirming) {
            Button("我已檢查，匯出") { export() }
            Button("取消", role: .cancel) {}
        } message: {
            Text(model.page.map(review) ?? "")
        }
        .alert("無法匯出", isPresented: .init(get: { !failure.isEmpty }, set: { if !$0 { failure = "" } })) {
            Button("好") {}
        } message: { Text(failure) }
        .sheet(item: $exported) { ExportSheet(exported: $0) }
    }

    private func review(_ page: Page) -> String {
        let on = page.boxes.filter(\.enabled)
        var lines = ["會遮 \(on.count) 個框，\(page.boxes.count - on.count) 個已取消。工具不保證找出全部個資，請放大看過再分享。"]
        let low = on.filter(\.low).count
        if low > 0 { lines.append("其中 \(low) 個低信心。") }
        if page.downscaled { lines.append("原圖太大，輸出會縮小。") }
        return lines.joined(separator: "\n")
    }

    private func export() {
        guard let page = model.page, let current = model.current, current.id == page.id else {
            failure = "圖片還沒準備好，請稍候再試。"
            return
        }
        let loaded = current.image
        do {
            let data = try Redactor.render(loaded.image, boxes: page.boxes, asPNG: loaded.isPNG)
            exported = try Exported(data: data, isPNG: loaded.isPNG)
        } catch {
            failure = error.localizedDescription
        }
    }

    @ViewBuilder private func status(_ page: Page) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            if page.working {
                HStack { ProgressView(); Text("正在本機辨識…") }
            } else if !page.error.isEmpty {
                Text(page.error).foregroundStyle(.red)
            } else if page.boxes.isEmpty {
                Text("沒有找到可遮的內容。請自己檢查，並在圖上拖曳畫框。").foregroundStyle(.orange)
            } else {
                Text("已標出 \(page.boxes.filter(\.enabled).count) 處。點框可取消，拖曳可補框。")
                if page.boxes.contains(where: { $0.enabled && $0.low }) {
                    Text("橘框＝把握較低，請特別確認。").foregroundStyle(.orange)
                }
            }
            if !page.note.isEmpty { Text(page.note).foregroundStyle(.orange) }
        }
        .font(.footnote)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func canvas(_ page: Page) -> some View {
        GeometryReader { space in
            if let current = model.current, current.id == page.id {
                let image = current.image.image
                let width = CGFloat(image.width), height = CGFloat(image.height)
                // 一般圖片整張放進畫面；長截圖改用寬度對齊、上下捲動。
                let long = height / width > 2.4
                let fit = long ? space.size.width / width : min(space.size.width / width, space.size.height / height)
                let scale = fit * zoom
                let scrolls = long || zoom > 1
                ScrollView([.horizontal, .vertical]) {
                    ZStack(alignment: .topLeading) {
                        Image(decorative: image, scale: 1).resizable()
                        ForEach(page.boxes) { box in overlay(box, scale: scale) }
                        if let draft {
                            Rectangle().fill(.black.opacity(0.5))
                                .frame(width: draft.width * scale, height: draft.height * scale)
                                .offset(x: draft.minX * scale, y: draft.minY * scale)
                        }
                    }
                    .frame(width: width * scale, height: height * scale)
                    .contentShape(Rectangle())
                    .onTapGesture(coordinateSpace: .local) { point in
                        model.tap(CGPoint(x: point.x / scale, y: point.y / scale), slack: 6 / scale)
                    }
                    .gesture(drawing(scale: scale, size: CGSize(width: width, height: height)),
                             including: scrolls && panning ? .subviews : .all)
                    .frame(minWidth: space.size.width, minHeight: space.size.height)
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("canvas")
                }
                .scrollDisabled(!(scrolls && panning))
                .simultaneousGesture(MagnifyGesture()
                    .onChanged { value in
                        let start = zoomStart ?? zoom
                        zoomStart = start
                        draft = nil
                        zoom = min(6, max(1, start * value.magnification))
                        if zoom > 1 { panning = true }
                    }
                    .onEnded { _ in zoomStart = nil })
                .overlay(alignment: .bottomTrailing) {
                    if scrolls {
                        Picker("手勢", selection: $panning) {
                            Text("畫框").tag(false)
                            Text("移動").tag(true)
                        }
                        .pickerStyle(.segmented)
                        .frame(width: 140)
                        .padding(6)
                        .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 10))
                    }
                }
                .onAppear { panning = long }
            } else if page.unreadable {
                Text("這張圖片打不開，請移除。").frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .id(page.id)
    }

    private func overlay(_ box: Box, scale: CGFloat) -> some View {
        Rectangle()
            .fill(box.enabled ? Color.black.opacity(preview ? 1 : 0.55) : .clear)
            .overlay {
                if !preview {
                    Rectangle().strokeBorder(box.enabled ? (box.low ? Color.orange : .red) : .gray,
                                             style: StrokeStyle(lineWidth: 1.5, dash: box.enabled ? [] : [4]))
                }
            }
            .frame(width: box.width * scale, height: box.height * scale)
            .offset(x: box.x * scale, y: box.y * scale)
            .allowsHitTesting(false)
    }

    private func drawing(scale: CGFloat, size: CGSize) -> some Gesture {
        DragGesture(minimumDistance: 8)
            .onChanged { value in
                guard zoomStart == nil else { return }
                let a = value.startLocation, b = value.location
                draft = CGRect(x: min(a.x, b.x) / scale, y: min(a.y, b.y) / scale,
                               width: abs(a.x - b.x) / scale, height: abs(a.y - b.y) / scale)
                    .intersection(CGRect(origin: .zero, size: size))
            }
            .onEnded { _ in
                if let rect = draft, !rect.isNull, rect.width * scale > 6, rect.height * scale > 6 { model.addBox(rect) }
                draft = nil
            }
    }

    private var strip: some View {
        ScrollView(.horizontal) {
            HStack {
                ForEach(Array(model.pages.enumerated()), id: \.element.id) { i, page in
                    Button { model.index = i } label: {
                        Group {
                            if let image = page.thumbnail {
                                Image(decorative: image, scale: 1).resizable().scaledToFill()
                            } else {
                                ProgressView()
                            }
                        }
                        .frame(width: 44, height: 56)
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                        .overlay(RoundedRectangle(cornerRadius: 6).stroke(i == model.index ? Color.accentColor : .gray.opacity(0.4), lineWidth: i == model.index ? 3 : 1))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("第 \(i + 1) 張")
                }
            }
            .padding(2)
        }
    }

    private func controls(_ page: Page) -> some View {
        VStack(spacing: 8) {
            Toggle("證件模式（整張圖的文字全遮）", isOn: .init(get: { page.coverAll }, set: { model.setCoverAll($0) }))
                .disabled(page.working || page.input == nil)
                .font(.subheadline)
            HStack {
                Button { model.undo() } label: { Label("復原", systemImage: "arrow.uturn.backward") }
                    .disabled(page.history.isEmpty)
                Spacer()
                Button { preview.toggle() } label: {
                    Label(preview ? "回到編輯" : "看成品", systemImage: preview ? "pencil" : "eye")
                }
                Spacer()
                Button(role: .destructive) { model.removeCurrent() } label: { Label("移除", systemImage: "trash") }
            }
            .buttonStyle(.bordered)
        }
    }
}
