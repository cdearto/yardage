import SwiftUI

@main
struct YardageApp: App {
    var body: some Scene {
        WindowGroup {
            RootView()
        }
    }
}

/// Film a shot, then measure it.
struct RootView: View {
    @State private var clip: URL?

    var body: some View {
        NavigationStack {
            CameraScreen { clip = $0 }
                .navigationTitle("Dead Country Club")
                .navigationBarTitleDisplayMode(.inline)
                .navigationDestination(item: $clip) { url in
                    ShotScreen(url: url)
                }
        }
    }
}
