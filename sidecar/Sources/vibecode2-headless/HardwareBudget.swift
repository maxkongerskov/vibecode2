import Foundation
#if canImport(Darwin)
import Darwin
#endif

/// Hardware-aware fallback budgets. Only used when a server does not advertise a context
/// window — advertised metadata always wins. Keeps unknown local models conservative on
/// smaller Macs instead of assuming a 32k/128k window that the machine may not fit.
struct HardwareBudget: Sendable, Equatable {
    let cpuLabel: String
    let unifiedMemoryGB: Int

    init(cpuLabel: String, unifiedMemoryGB: Int) {
        self.cpuLabel = cpuLabel
        self.unifiedMemoryGB = max(0, unifiedMemoryGB)
    }

    static func detect() -> HardwareBudget {
        let memory = Double(ProcessInfo.processInfo.physicalMemory) / (1024 * 1024 * 1024)
        let rounded = Int((memory / 8.0).rounded() * 8.0)
        var cpu = "Apple Silicon"
        #if canImport(Darwin)
        var size = 0
        if sysctlbyname("machdep.cpu.brand_string", nil, &size, nil, 0) == 0, size > 0 {
            var buffer = [CChar](repeating: 0, count: size)
            if sysctlbyname("machdep.cpu.brand_string", &buffer, &size, nil, 0) == 0 {
                let raw = String(cString: buffer)
                cpu = raw.hasPrefix("Apple ") ? String(raw.dropFirst(6)) : raw
            }
        }
        #endif
        return HardwareBudget(cpuLabel: cpu, unifiedMemoryGB: rounded)
    }

    /// Conservative context fallback for a model that advertises no window.
    func recommendedWindow(compact: Bool, frontier: Bool) -> Int {
        let memory = unifiedMemoryGB > 0 ? unifiedMemoryGB : 16
        if compact {
            if memory <= 16 { return 8_192 }
            if memory <= 32 { return 16_384 }
            return 32_768
        }
        if frontier {
            if memory <= 16 { return 32_768 }
            if memory <= 32 { return 65_536 }
            if memory <= 64 { return 131_072 }
            return 128_000
        }
        if memory <= 16 { return 16_384 }
        if memory <= 32 { return 32_768 }
        return 65_536
    }

    var summary: String {
        "\(cpuLabel) · \(unifiedMemoryGB) GB unified memory"
    }
}
