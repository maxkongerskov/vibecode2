import Foundation

@main
enum VibeCode2Headless {
    static func main() {
        if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--attachment-text" {
            exit(AttachmentText.extract(format: CommandLine.arguments[2]))
        }
        // cua_driver and other stdio MCP servers are wrapped in our stdio proxy when the engine
        // launches them. These modes speak MCP on stdio and must run before the sidecar's
        // hook-home/RunLoop setup.
        if CommandLine.arguments.count > 1, CommandLine.arguments[1] == "--cua-proxy" {
            exit(CuaProxy.run(arguments: Array(CommandLine.arguments.dropFirst(2)), mode: .computerUse))
        }
        if CommandLine.arguments.count > 1, CommandLine.arguments[1] == "--mcp-proxy" {
            exit(CuaProxy.run(arguments: Array(CommandLine.arguments.dropFirst(2)), mode: .generic))
        }
        // The Phase 9 browser driver needs WebKit, and WebKit refuses to be created off the main
        // thread — `WKWebViewConfiguration()` off it kills the process (SIGKILL), and so does
        // compiling a content rule list. So the sidecar keeps the real main thread for the web view
        // and its delegate callbacks: `main()` owns and pumps `RunLoop.main`, while the stdio loop
        // and every turn run on a detached task. Nothing else in the sidecar needs the main thread.
        //
        // The desk runs only the hooks the desk wrote: AgentCore's user-scope hooks home
        // points at VibeCode2's own folder, and the project-scope opt-in stays untouched.
        do {
            try EngineHome.configure()
        } catch {
            FileHandle.standardError.write(
                Data("vibecode2-headless: could not prepare the engine folder: \(error)\n".utf8))
        }
        let finished = DispatchSemaphore(value: 0)
        Task.detached {
            let sidecar = Sidecar()
            await sidecar.runStdio()
            finished.signal()
        }
        // stdin closed and the session shut down: leave. Main-actor work the last turn posted
        // (closing the web view) has already been awaited by `shutdown()`.
        while finished.wait(timeout: .now() + 0.05) == .timedOut {
            RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.05))
        }
    }
}
