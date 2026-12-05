// iOS 與 macOS（本機檢查用）的差異集中在這裡。
import SwiftUI
#if canImport(UIKit)
import UIKit
#else
import AppKit
#endif

enum Clipboard {
    static func copy(_ text: String) {
        #if canImport(UIKit)
        // localOnly：不經通用剪貼板傳到其他裝置。
        UIPasteboard.general.setItems([["public.utf8-plain-text": text]], options: [.localOnly: true])
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #endif
    }

    static func copy(image data: Data, isPNG: Bool) {
        #if canImport(UIKit)
        UIPasteboard.general.setItems([[isPNG ? "public.png" : "public.jpeg": data]], options: [.localOnly: true])
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setData(data, forType: isPNG ? .png : NSPasteboard.PasteboardType("public.jpeg"))
        #endif
    }
}

extension View {
    @ViewBuilder func inlineTitle() -> some View {
        #if os(iOS)
        navigationBarTitleDisplayMode(.inline)
        #else
        self
        #endif
    }
}
