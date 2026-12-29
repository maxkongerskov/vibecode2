import Foundation

@main
enum VibeCode2Headless {
    static func main() async {
        // The desk runs only the hooks the desk wrote: AgentCore's user-scope hooks home
        // points at VibeCode2's own folder, and the project-scope opt-in stays untouched.
        do {
            try EngineHome.configure()
        } catch {
            FileHandle.standardError.write(
                Data("vibecode2-headless: could not prepare the engine folder: \(error)\n".utf8))
        }
        let sidecar = Sidecar()
        await sidecar.runStdio()
    }
}
