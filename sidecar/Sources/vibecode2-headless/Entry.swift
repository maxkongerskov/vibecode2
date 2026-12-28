import Foundation

@main
enum VibeCode2Headless {
    static func main() async {
        let sidecar = Sidecar()
        await sidecar.runStdio()
    }
}
