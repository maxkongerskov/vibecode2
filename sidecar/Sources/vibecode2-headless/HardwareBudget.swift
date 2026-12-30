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

    /// Options a user can opt into for a local runtime; never written to a server
    /// silently. Ollama consumes `num_ctx`/`num_parallel`/`num_batch` via its API/options.
    struct RuntimeRecommendation: Sendable, Equatable, Codable {
        let contextLength: Int
        let parallel: Int
        let batchSize: Int
        let gpuLayers: String
        let estimatedModelGB: Double?
        let safeMemoryBudgetGB: Double
        let ollamaOptions: [String: Int]
        let note: String
    }

    /// Estimate GGUF/MLX weight memory from parameter count and quantization label.
    static func weightBytesPerParameter(quantization: String?) -> Double {
        let q = (quantization ?? "").lowercased()
        if q.contains("q2") || q.contains("iq2") || q.contains("2-bit") || q.contains("2bit") { return 0.38 }
        if q.contains("q3") || q.contains("iq3") || q.contains("3-bit") || q.contains("3bit") { return 0.48 }
        if q.contains("q4") || q.contains("iq4") || q.contains("4-bit") || q.contains("4bit") || q.contains("mlx") { return 0.62 }
        if q.contains("q5") || q.contains("iq5") || q.contains("5-bit") || q.contains("5bit") { return 0.74 }
        if q.contains("q6") || q.contains("6-bit") || q.contains("6bit") { return 0.86 }
        if q.contains("q8") || q.contains("8-bit") || q.contains("8bit") { return 1.06 }
        if q.contains("f16") || q.contains("fp16") || q.contains("bf16") || q.contains("16-bit") { return 2.0 }
        if q.contains("f32") || q.contains("fp32") { return 4.0 }
        return 0.62 // conservative 4-bit default when the server omits quantization
    }

    /// Recommended, user-opt-in runtime settings. Keeps at least 25% of unified memory
    /// free; if the model weights do not fit, recommends a partial offload and a smaller
    /// context instead of pretending the machine can hold the full model.
    func recommendations(
        parameterCountB: Double?,
        quantization: String? = nil,
        compact: Bool = false,
        frontier: Bool = false
    ) -> RuntimeRecommendation {
        let memory = Double(unifiedMemoryGB > 0 ? unifiedMemoryGB : 16)
        let safeBudget = max(1, (memory * 0.75 * 10).rounded() / 10)
        let modelGB: Double? = parameterCountB.flatMap { params in
            guard params > 0 else { return nil }
            let bytes = Self.weightBytesPerParameter(quantization: quantization)
            return ((params * bytes * 1.15) * 10).rounded() / 10
        }
        let fitsFully = modelGB.map { $0 <= safeBudget } ?? true
        let baseWindow = recommendedWindow(compact: compact, frontier: frontier)
        var context = baseWindow
        if let modelGB, !fitsFully {
            // Partial offload: keep a conservative context so KV cache does not exhaust RAM.
            context = min(context, modelGB > safeBudget * 1.4 ? 4_096 : 8_192)
        } else if let modelGB, modelGB > safeBudget * 0.6 {
            context = min(context, max(4_096, baseWindow / 2))
        }
        let parallel = fitsFully && memory >= 32 ? 2 : 1
        let batch = memory >= 64 ? 2048 : memory >= 32 ? 1024 : 512
        let gpuLayers = fitsFully ? "all" : "partial"
        let note = fitsFully
            ? "Weights fit comfortably; full GPU/Metal offload is safe."
            : "Weights exceed the safe unified-memory budget; use partial offload or a smaller quantization."
        return RuntimeRecommendation(
            contextLength: max(2_048, min(1_000_000, context)),
            parallel: parallel,
            batchSize: batch,
            gpuLayers: gpuLayers,
            estimatedModelGB: modelGB,
            safeMemoryBudgetGB: safeBudget,
            ollamaOptions: [
                "num_ctx": max(2_048, min(1_000_000, context)),
                "num_parallel": parallel,
                "num_batch": batch
            ],
            note: note)
    }

    var summary: String {
        "\(cpuLabel) · \(unifiedMemoryGB) GB unified memory"
    }
}
