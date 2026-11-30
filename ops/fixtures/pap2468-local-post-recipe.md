# PAP-2468 local executable recipe pilot

Run from the repository root using the pinned local dependencies:
`node node_modules/vitest/vitest.mjs run --config ops/fixtures/vitest.pap2468-local-post-recipe.config.ts`.

The disposable local Workers runtime applies the real migration chain, seeds only synthetic prerequisites, invokes canonical PostDraftService, attachment reservation/confirmation with actual local R2, PostWorkflowAuthority, and EditorialCommandService with HoEditorialAuthority. The HO context label is staging solely to exercise the existing policy in the isolated test; the runtime and bindings remain local. A separate local D1 journal records each original intent before dispatch, and a repeated call after a simulated lost response reads the actual immutable domain receipt/snapshot/audit, not a second event. Existing intent without proof never automatically dispatches, even if readback is absent. The runner has no deployed endpoint, live target selector or credential handling. Staging adapter, actual actor/session/fixture provenance, protected CI and authorized execution are separate work; this is not authenticated G4 or a general autonomous writer.

The executable test also uses the default Vitest discovery pattern (.test.ts), so the original protected four-shard CI executes it without changing CI or suppressing checks.
