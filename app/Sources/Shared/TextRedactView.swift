import SwiftUI

struct TextRedactView: View {
    @State var text: String
    @State private var rules: [ManualRule] = []
    @State private var off: Set<String> = []
    @State private var blocks = false
    @State private var term = ""
    @State private var category = "name"
    @State private var result: TextAnalysis?
    @State private var categories: [ManualCategory] = []
    @State private var failure = ""
    @State private var confirming = false
    @State private var copied = false
    @FocusState private var editing: Bool

    /// ponytail: 與網頁版小卡片相同的上限；更長的內容請分段。
    private let limit = 20_000

    var body: some View {
        List {
            Section("原文") {
                TextEditor(text: $text)
                    .frame(minHeight: 120)
                    .focused($editing)
                    .accessibilityIdentifier("source")
                PasteButton(payloadType: String.self) { strings in
                    if let first = strings.first { text = first }
                }
            }
            if !failure.isEmpty { Text(failure).foregroundStyle(.red) }
            if let result {
                Section("遮蔽結果") {
                    Text(result.masked).accessibilityIdentifier("masked")
                    Toggle("用 █ 取代（不顯示類別）", isOn: $blocks)
                    Button {
                        editing = false
                        confirming = true
                    } label: {
                        Label(copied ? "已複製" : "複製遮蔽結果", systemImage: copied ? "checkmark" : "doc.on.doc")
                    }
                    .accessibilityIdentifier("copy")
                }
                Section("找到 \(result.items.count) 處（關掉＝不遮）") {
                    ForEach(result.items) { item in
                        Toggle(isOn: .init(get: { item.selected }, set: { on in
                            if on { off.remove(item.id) } else { off.insert(item.id) }
                        })) {
                            VStack(alignment: .leading) {
                                Text(item.label)
                                Text(item.text).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                            }
                        }
                    }
                }
                Section("自己加要遮的字（每一處都遮）") {
                    TextField("例如姓名、暱稱", text: $term).focused($editing).autocorrectionDisabled()
                    Picker("類別", selection: $category) {
                        ForEach(categories, id: \.value) { Text($0.choice).tag($0.value) }
                    }
                    Button("加入") { addRule() }.disabled(term.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || rules.count >= 50)
                    ForEach(Array(rules.enumerated()), id: \.element) { i, rule in
                        HStack {
                            Text(rule.text).lineLimit(1)
                            Spacer()
                            Text("\(i < result.counts.count ? result.counts[i] : 0) 處").foregroundStyle(.secondary)
                        }
                    }
                    .onDelete { rules.remove(atOffsets: $0) }
                }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle("文字遮蔽")
        .inlineTitle()
        .onAppear {
            do { categories = try Engines.shared.get().categories() } catch { failure = error.localizedDescription }
        }
        .task(id: Key(text: text, rules: rules, off: off, blocks: blocks)) { await run() }
        // 原文改了，以位置記的取消勾選就失效，回到預設全遮。
        .onChange(of: text) { off = [] }
        .alert("複製前請確認", isPresented: $confirming) {
            Button("我已檢查，複製") {
                if let result { Clipboard.copy(result.masked); copied = true }
            }
            Button("取消", role: .cancel) {}
        } message: {
            Text("工具不保證找出全部個資。沒有標籤的姓名、暱稱不會自動遮，請看過結果再貼出。")
        }
    }

    private struct Key: Equatable {
        var text: String, rules: [ManualRule], off: Set<String>, blocks: Bool
    }

    private func addRule() {
        let rule = ManualRule(text: term.trimmingCharacters(in: .whitespacesAndNewlines), category: category)
        if !rules.contains(where: { $0.text == rule.text }) { rules.append(rule) }
        term = ""
    }

    private func run() async {
        // 結果一變就不再算「已複製」。
        copied = false
        result = nil
        guard !text.isEmpty else { failure = ""; return }
        guard text.utf16.count <= limit else { failure = "一次最多 \(limit) 字，請分段。"; return }
        try? await Task.sleep(for: .milliseconds(200))
        if Task.isCancelled { return }
        let (text, rules, off, blocks) = (text, rules, off, blocks)
        do {
            let analysis = try await Task.detached { try Engines.shared.get().text(text, rules: rules, off: off, blocks: blocks) }.value
            if !Task.isCancelled { result = analysis; failure = "" }
        } catch {
            failure = error.localizedDescription
        }
    }
}
