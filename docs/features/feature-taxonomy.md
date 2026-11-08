# PINO Feature Taxonomy

This document defines how canonical feature records are named and related. It exists to prevent a surface, rollout, legacy snapshot, or aggregate proposal from being mistaken for the owner of domain semantics.

## Three independent axes

Every registry entry has three separate concepts:

1. **Feature scope** — what kind of thing this record owns or coordinates (`featureKind`).
2. **Implementation readiness** — whether implementation may begin or continue (`readinessStatus`).
3. **Delivery state** — what has actually been proven in code/environment (`implementationStatus` plus delivery evidence).

None of these axes names or mandates a particular coding agent. ChatGPT, Work, Codex, a human engineer, or another authorized implementation agent must obey the same repository contract.

## Canonical feature kinds

- `PRODUCT_CAPABILITY` — owns bounded product/domain behavior and invariants.
- `EXPERIENCE_SLICE` — composes canonical capabilities into a user-facing experience; it must not duplicate the underlying domain rules.
- `FOUNDATION` — shared identity, access, time, delivery, policy, or other substrate used by multiple capabilities.
- `INTEGRATION_SLICE` — cutover/rollout/integration work that composes existing owners; it is not a second semantic owner.
- `GOVERNANCE` — engineering/delivery control-plane behavior, not product runtime behavior.
- `LEGACY_SNAPSHOT` — reconstructed or superseded evidence only; never future implementation authority.
## Scope relationships

The registry may use these relationship fields:

- `scopeParentFeatureId` — this entry is a child experience/slice inside the named parent scope.
- `supersededByFeatureIds` — legacy behavior was split into or replaced by the named canonical features.
- `overlapsWithFeatureIds` — scopes intentionally touch the same operational area; the relationship must be symmetric and `scopeNote`/kind/dependencies explain authority.
- `scopeNote` — concise boundary text when the relationship cannot be represented safely by dependency alone.

A dependency means “this feature needs that feature.” It does **not** mean both features own the same rules.

## Naming rules

Canonical titles should describe the owned scope, not the temporary implementation tool or branch.

- Legacy evidence uses the prefix `Legacy Snapshot —`.
- Rollout/cutover records use an integration-oriented title such as `Operational Rollout` or `Integration Cutover`.
- Future umbrella proposals say `Future Aggregate` when narrower canonical capabilities already exist.
- Readiness words such as `ready`, `staging`, or `production` belong in lifecycle/status unless readiness itself is the domain behavior being modeled.

Stable `featureId` and `featureCode` values are not renamed merely to improve display wording. They remain durable operator/machine identities.
## Reconciled overlap families

### Piner

`PSP-MEMBER` is the member shell/experience. `PSP-HOME` is a child experience inside it. Shared auth, commercial, Journey, delivery, participation, Open Studio, and content semantics remain with their Core feature owners.

### Pinoria

`PNR-HOUSE` is an integration rollout, not a replacement domain model. `PNR-ACT` and `PNR-COMP` are legacy/current-state evidence. `PNR-COMP-READY` owns the approved Companion progression/readiness slice; `PNR-WISH` owns Wish semantics.

### Workforce

`WFM-CUT` is only the Team OS integration/cutover. `WFM-STAFF`, `WFM-SHIFT`, and `WFM-TIME` remain semantic owners. `WFM-SCHED` is a future aggregate proposal and cannot redefine already-canonical `WFM-PLAN` or `WFM-SHIFT` behavior without explicit reconciliation.

### School

SCH-PARENTS-GUARDIANS is the standalone Core Identity product capability for canonical Parent/Contact/current-only Guardian truth. SCHOOL is an explicit feature domain (SCH- prefix), not an alias for PLT-BO, which owns only BO shell/surface composition. Parent/Student identity and audit truth are never duplicated in Student or Portal consumers.

### Legacy Platform records

Legacy Identity/Trial, Member Session, Membership/Booking, Open Studio, Registration/Attendance, Running Class, and Session records point to their canonical replacement features. `PLT-SYLLABUS-LEGACY` has no one-to-one replacement and therefore remains evidence only until a new canonical syllabus feature is explicitly approved.

## Retired feature identities

`docs/features/retired-feature-registry.json` is a tombstone ledger, not a second active registry. A retired feature:

- is excluded from `pino:slices`, delivery entry, readiness, and PLT-CARE ownership;
- keeps its historical spec paths available as audit/reconstruction evidence;
- permanently reserves its prior `featureCode` and `featureId`;
- names the active canonical successor(s) that replaced its authority;
- cannot be restored by editing a status field. Reintroduction requires an explicit Founder/governance decision and a new active feature identity unless the retirement itself is intentionally reversed.

## Agent-neutral implementation gate

`READY_FOR_IMPLEMENTATION` means the approved scope and implementation handoff are complete enough for any authorized implementation agent to execute without inventing a new product or architecture decision.

It never means merge-ready, staging-ready, production-ready, or live. Those are separate delivery gates.
