// swift-tools-version: 5.10
//
// VibeCode2 sidecar — the headless engine process Electron main spawns.
// It links AgentCore (VibeCoder's Swift agent loop) at a pinned revision; it never
// edits VibeCoder's tree.
//
// For fast local iteration set VIBECODE2_AGENTCORE_PATH to a local VibeCoder checkout
// (absolute path). Without it the build resolves the pinned Git revision.

import Foundation
import PackageDescription

let pinnedAgentCoreRevision = "b26a0a8e8617919807fb7e87c4ab950c11c0b23b"

let agentCore: Package.Dependency = {
    if let local = ProcessInfo.processInfo.environment["VIBECODE2_AGENTCORE_PATH"], !local.isEmpty {
        return .package(path: local)
    }
    return .package(
        url: "https://github.com/maxkongerskov/VibeCoder.git",
        revision: pinnedAgentCoreRevision
    )
}()

let package = Package(
    name: "VibeCode2Sidecar",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "VibeCode2Protocol", targets: ["VibeCode2Protocol"]),
        .executable(name: "vibecode2-headless", targets: ["vibecode2-headless"])
    ],
    dependencies: [agentCore],
    targets: [
        .target(
            name: "VibeCode2Protocol",
            path: "Sources/VibeCode2Protocol",
            swiftSettings: [.enableExperimentalFeature("StrictConcurrency")]
        ),
        .executableTarget(
            name: "vibecode2-headless",
            dependencies: [
                "VibeCode2Protocol",
                .product(name: "AgentCore", package: "VibeCoder")
            ],
            path: "Sources/vibecode2-headless",
            swiftSettings: [.enableExperimentalFeature("StrictConcurrency")]
        )
    ]
)
