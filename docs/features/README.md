# PINO Feature Specifications

This directory is the product-behavior layer between Founder intent and implementation.

## Canonical navigation

Do **not** maintain a manual feature list in this README.

Use:

- `feature-registry.json` — machine-readable canonical feature/readiness registry;
- `feature-taxonomy.md` — feature kinds, naming, supersession, and overlap rules;
- `INDEX.md` — generated human-readable index;
- `TEMPLATE.md` — new feature-spec template;
- `HANDOFF_TEMPLATE.md` — implementation-handoff template;
- `../feature-governance.md` — lifecycle and governance rules.

Run `npm run features:index` after changing the registry. CI fails when the generated index drifts.

## Status model

- `RECONSTRUCTED` — derived from current code, tests, migrations, and accepted ADRs. Useful as current-state documentation, but not Founder-approved future implementation authority.
- `PROPOSED` — future behavior proposal. It must not be implemented merely because it exists here.
- `APPROVED` — Founder-approved behavior and implementation authority unless superseded by a newer approved spec or accepted ADR.
- `SUPERSEDED` — historical only.

Implementation state (`IMPLEMENTED`, `PARTIAL`, `NOT_STARTED`) is separate from spec authority.

Readiness is also separate. A feature can be `APPROVED` yet still be `READY_WITH_PREREQUISITES` or otherwise not ready for implementation.

## Rule for AI contributors

Before implementing material business behavior:

1. resolve the feature in `feature-registry.json`;
2. read the approved/reconstructed/proposed spec according to its authority status;
3. verify the Platform Foundations review;
4. follow relevant ADRs;
5. require the registered handoff when readiness is `READY_FOR_IMPLEMENTATION`;
6. run `npm run verify:feature-contracts` before review.

Only registry entries at `READY_FOR_IMPLEMENTATION` may begin canonical runtime implementation without a new Founder/product decision.

`RECONSTRUCTED_ONLY` describes current reality but is not approval to redesign or extend it. `PROPOSAL_ONLY` may proceed through discussion/prototype work but not canonical runtime implementation.

If code conflicts with an approved spec, surface the drift rather than silently choosing one side.
