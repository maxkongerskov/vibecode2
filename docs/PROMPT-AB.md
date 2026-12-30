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
