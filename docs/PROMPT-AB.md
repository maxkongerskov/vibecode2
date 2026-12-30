# Family prompt guidance A/B validation (Phase 7)

Family guidance is added conservatively by `ModelCapabilityProfile.guidance`. To validate it empirically with the same tasks/endpoint/model:

1. Run the live benchmark/qualification subset with guidance (default):
   ```bash
   npm run bench -- --live --base-url <url> --model <id> --id <task> --repeats 3
   ```
2. Run the same command with `VIBECODE2_DISABLE_FAMILY_GUIDANCE=1` (this removes only `Family guidance:` lines; capability/safety/quantization lines stay).
3. Compare reports:
   ```bash
   npm run bench:prompt-ab -- --with benchmarks/results/live-with.json --without benchmarks/results/live-without.json
   ```
   `scripts/benchmark/prompt-ab-lib.mjs` prints `keep-guidance`, `remove-guidance`, `neutral` or `insufficient-data`. A family line is removed only when disabling it improves accuracy by more than 5 points; equal-accuracy runs stay neutral and should be re-run rather than prompt-folklore edits. `tests/benchmark-prompt-ab.test.ts` covers the decision rules and `tests/sidecar-roundtrip.test.ts` verifies the switch preserves the neutral harness prompt.

## Live validation result (2026-12-30)

Run (baseline arm before the `read_file` trailing-newline fix; kept as `qwen3.5-4b-q4-prefix`) on the reachable local Unsloth Studio endpoint (`http://127.0.0.1:8888/v1`) with
`unsloth/Qwen3.5-4B-MTP-GGUF` (UD-Q4_K_XL, snapshot
`86835bf9949e4d14d6860f7910b1340ad4f271a9`, context 32768, 20 natural tasks × 3 repeats,
VibeCode2 only):

- with family guidance: **54/60 (90.0%)**, 22 tool errors, 1,529,134 ms total wall
- without family guidance (`VIBECODE2_DISABLE_FAMILY_GUIDANCE=1`): **53/60 (88.3%)**, 22 tool errors, 2,139,773 ms total wall
- decision: **neutral** — −1.7 accuracy points is inside the 5-point noise band; the
  two runs flipped `live-count-lines` and `live-rename-file` in opposite directions, so
  the guidance line is not removed on this evidence (re-run on more models/hardware before
  changing prompt folklore).

Artifacts: `docs/evidence/prompt-ab-latest.json`, `docs/evidence/prompt-ab-latest.md`,
`benchmarks/results/qualification/qwen3.5-4b-q4-prefix/`, and
`benchmarks/results/qualification/qwen3.5-4b-prompt-without/`.

