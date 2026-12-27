// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "YardageCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "YardageCore", targets: ["YardageCore"])],
    targets: [
        .target(name: "YardageCore"),
        .testTarget(name: "YardageCoreTests", dependencies: ["YardageCore"], resources: [.copy("Clips")]),
    ]
)
