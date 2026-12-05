import SwiftUI

@main
struct NiKanBuDaoApp: App {
    @Environment(\.scenePhase) private var phase

    init() { Exported.removeLeftovers() }

    var body: some Scene {
        WindowGroup {
            // App 切換器的快照不露出原文、原圖。
            HomeView().overlay {
                if phase != .active { Color.gray.ignoresSafeArea() }
            }
        }
    }
}
