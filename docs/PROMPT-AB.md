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

Run on the explicitly selected hosted OpenRouter endpoint with
`deepseek/deepseek-v4.1-flash-1214` (provider-managed quantization, context 32768,
20 natural tasks × 3 repeats = 60 matched VibeCode2 attempts per arm; synthetic fixtures
only):

- with family guidance: **59/60 (98.3%)**, 28 tool errors
- without family guidance (`VIBECODE2_DISABLE_FAMILY_GUIDANCE=1`): **60/60 (100.0%)**, 25 tool errors
- decision under the original grading: **neutral** — +1.7 points without guidance is inside the 5-point decision band.
- Audit correction: `live-create-and-run` attempt 2 changed from failure to pass. The archived comparison overwrote earlier repeats. `live-edit-greeting` attempt 1 with guidance also ended at `length` and received credit under the original rule. The two archives do not record the state of the guidance switch. The current comparator checks unique attempt keys and recorded configuration before making a decision.

Artifacts: `docs/evidence/prompt-ab-latest.json`, `docs/evidence/prompt-ab-latest.md`,
`benchmarks/results/qualification/ab-hosted-deepseek-with/`, and
`benchmarks/results/qualification/ab-hosted-deepseek-without/`.
