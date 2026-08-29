---
title: Recurring Learning Commercial Spine Current-Main Audit — 2026-08-29
document_type: INDEPENDENT_PRE_MAIN_STATE_AUDIT
spec_status: RECONSTRUCTED
feature_id: recurring-learning-commercial-spine
canonical_repo: pino-core
authority: Evidence audit against approved spec/handoff; does not authorize production
reviewed_main: 47a6b242d44f1f1f48f9c86615fd8e0133a1921b
---

# Recurring Learning Commercial Spine Current-Main Audit — 2026-08-29

## Purpose and conclusion

This audit compares the approved Recurring Learning Commercial Spine handoff against exact current-main migrations, runtime modules and tests because the feature registry was stale at `NOT_STARTED / READY_FOR_CODEX` while executable Core code already existed.

**Conclusion: PASS for current-main local integration state.** The approved Slice B commercial spine is materially implemented and locally integrated. This change reconciles the registry to `IMPLEMENTED / LOCAL_INTEGRATED` after the audit and a full green repository verification.

This conclusion is limited to canonical local integration. It does not authorize remote D1 mutation, staging/production migration, binding, deploy, traffic, Piner consumer runtime, or any production cutover.

No P0/P1 semantic gap was found in the reviewed commercial owner contract. One documentation-level naming drift is recorded below.

## Authority reviewed

- `docs/features/approved/recurring-learning-commercial-spine.md`
- `docs/features/approved/recurring-learning-commercial-spine-runtime-handoff-v1.md`
- ADR 0029 and ADR 0030 through the parent handoff/readiness chain
- current migration chain through `0045_syllabus_delivery_window_authority.sql`
- current Membership, Identity, Participation, Delivery, Catalog, Policy and BO transport source

## Schema and ownership mapping

| Handoff area | Current-main evidence | Audit |
| --- | --- | --- |
| Student / Parent / Guardian | `0021_student_guardian_house_membership_foundation.sql`; Identity application services | PASS |
| DOB precision | `0039_student_birth_year_only_precision.sql`; Student Profile service/tests | PASS |
| durable House Membership | `0021`; `HouseMembershipService`; qualifying Attendance provenance tests | PASS |
| Subscription lifecycle | `0022_subscription_service_units_specialty_entitlement.sql`; `SubscriptionService` | PASS |
| immutable Service Unit ledger | `0022`; `SubscriptionService`; unique PURCHASED/CONSUME/CARRY guards | PASS |
| Pause | `0022`; `CommercialOverlayService` | PASS |
| Renewal / upgrade / downgrade lineage | `0022`; `SubscriptionService` | PASS |
| Renewal Grace | `0022`; `CommercialOverlayService`; Participation settlement integration | PASS |
| Specialty Entitlement | `0022`; `CommercialOverlayService` | PASS |
| recurring Enrollment | `0023_enrollment_recurring_seat_authority.sql`; `EnrollmentService` | PASS |
| placement/capacity authority | `0023`; Delivery/Enrollment services and DB triggers | PASS |
| projected completion | `SubscriptionProjectedCompletionService` | PASS |
| staff permissions | canonical permission registry + private BO learner-delivery control plane | PASS |
| audit/idempotency | `AuditRepository`, command receipts, D1 atomic writer, unique indexes | PASS |

The implementation keeps the intended ownership split: Identity owns Student/Parent/Guardian; Membership owns House Membership and recurring commercial state; Delivery owns Running Class/Session/capacity; Catalog owns Path/Specialty; Participation owns Attendance settlement; Policy Center owns typed policy resolution.

No alternate Piner/browser ledger was found or required for this feature.

## Lifecycle and persistence findings

`subscriptions` stores only `DRAFT | ACTIVE | COMPLETED | SUPERSEDED | CANCELLED`. The migration guards illegal initial/transition states, requires PURCHASED provenance before activation, preserves predecessor lineage, and forbids destructive history deletion.

`service_unit_movements` is append-only. PURCHASED, CARRY_IN, SERVICE_GRANT and CONSUME have signed quantity rules and one-time indexes; consumption is tied to a Session and constrained to the Subscription Path.

Pause and Enrollment are effective-dated separately from Subscription lifecycle. Enrollment stores fixed/flexible placement shape, seat continuity and half-open effective ranges. Running Class structure and restrictive hard-capacity changes are database guarded once recurring demand exists.

The current DOB migration supports `UNKNOWN | YEAR_ONLY | YEAR_MONTH | FULL_DATE` without fabricating missing facts, while preventing downgrade or mutation of already-known year/month/day facts.

## Renewal Grace closure

A focused audit initially treated Grace settlement as a possible gap because the Membership overlay service itself exposes authorize/resolve/revoke rather than a `settle` method.

Current main closes that behavior in the correct owning execution path: `ParticipationSettlementService`.

- `RENEWAL_GRACE` participation records `DEFERRED_RENEWAL_GRACE` rather than consuming immediately.
- each occurrence records canonical Grace authorization provenance;
- database authority enforces the authorization window/max occurrence constraint;
- `settleOutstandingRenewalGrace(...)` requires an ACTIVE `RENEWAL` successor;
- outstanding Grace Sessions are planned as Service Unit consumption on the successor;
- the consumption set + audit + command receipt commit atomically;
- insufficient successor units fail the whole settlement without partial consumption;
- replay returns the same settled Session set.

This is consistent with the approved separation between recurring commercial authority and Attendance/Participation settlement.

## Access and trust findings

Canonical permissions include:

- `student.profile.view`
- `membership.subscription.view`
- `membership.subscription.manage`
- `learning.policy.manage`

The private BO learner/delivery control plane derives scope from canonical resources and ignores forged actor IDs. BO tests prove subscription acquisition replay, view/manage separation and audit actor provenance.

Parent/member authorization remains relationship-based through the separately governed member-authentication/Guardian boundary. This commercial feature does not create a second Parent identity or rely on staff RBAC to prove Parent ownership.

## Fresh validation performed by this audit

A clean isolated current-main-derived worktree was created for this audit. Existing unrelated local worker worktrees were left untouched.

Fresh local migration:

```text
npm run migrate:local
45/45 migrations applied successfully through 0045
```

Focused exact-current-branch tests:

```text
identity-membership-foundation                     14 passed
membership-commercial-spine                       13 passed
enrollment-recurring-seat-authority                18 passed
subscription-projected-completion                  11 passed
bo-learner-delivery-control-plane                  18 passed
participation-attendance-settlement                13 passed
------------------------------------------------------------
focused total                                      87 passed
```

`npm run verify:module-boundaries` also passed after the focused suite.

These tests cover the load-bearing rules listed by the handoff: identity/membership uniqueness, DOB precision, lifecycle, purchase/carry/grant/consume, replay, Path lineage, Pause, Grace, Specialty, placement/capacity, renewal continuity, schedule transfer, projected completion, permission scope and settlement provenance.

## Handoff acceptance map

- **DOB precision/promotion/enrichment:** PASS — schema + Identity tests include UNKNOWN/YEAR_ONLY/YEAR_MONTH/FULL_DATE and immutable known facts.
- **House Membership uniqueness/provenance:** PASS — Student and source Attendance uniqueness, no implicit membership on identity creation.
- **Subscription lifecycle and immutable ledger:** PASS — state guards, append-only movements and preserved history.
- **positive purchase/carry/grant and CONSUME=-1:** PASS.
- **no cross-Path commercial carry/consumption:** PASS — lineage/Path constraints are database authoritative.
- **balance and SUPERSEDED availability:** PASS — historical balance retained, effective availability zero for terminal predecessor.
- **activation/change/renewal replay:** PASS — command receipts and normalized fingerprints are exercised.
- **double consume/carry prevention:** PASS — domain unique indexes + replay behavior; no read/check/write-only authority.
- **commitment/placement/flexible intervals/future enrollment:** PASS.
- **Pause seat preservation:** PASS — Pause changes projected delivery without deleting recurring Enrollment or ledger.
- **transfer/renewal seat continuity:** PASS — database lineage and application tests cover both.
- **Renewal Grace bounds and settlement:** PASS — Policy version provenance + deferred occurrence + atomic successor settlement.
- **Specialty grant/revoke:** PASS.
- **permission/scope/actor provenance:** PASS for staff/private BO contracts; Parent ownership remains delegated to member-auth Guardian boundary.
- **audit/receipt atomicity:** PASS in reviewed mutation paths.
- **fresh migration:** PASS.

## Final validation evidence

After registry/index reconciliation, `npm run verify` completed successfully on this isolated worktree. The verification included feature-governance checks, Platform Foundations checks, migration portability, greenfield rebase verification, module boundaries, runtime config, native ops tests, and the complete Vitest suite.

Final suite result: **79 test files passed, 610 tests passed, 0 failed**. The migration verifier confirmed the full `0001..0045` chain and representative upgrade paths.

## Non-blocking documentation drift

The handoff lists several audit families in conceptual uppercase form, for example `SUBSCRIPTION_ACTIVATED` and `SERVICE_UNIT_MOVEMENT_APPENDED`. Executable current-main audit actions use canonical dotted names such as `membership.subscription_activated`, `membership.service_unit_consumed`, `membership.renewal_grace_authorized` and related action-specific events.

This is naming/documentation drift rather than missing provenance: the runtime emits typed canonical audit actions with actor/subject payload inside the same protected atomic boundaries. Future handoff cleanup should describe the canonical executable names or explicitly state that the uppercase names are conceptual families.

Severity: **P2 documentation consistency**. It does not block `LOCAL_INTEGRATED` status.

## Registry reconciliation applied

Full `npm run verify` passed on this branch, so this change updates only the stale lifecycle fields for `recurring-learning-commercial-spine`:

```json
"implementationStatus": "IMPLEMENTED",
"readinessStatus": "LOCAL_INTEGRATED"
```

Keep the approved v1 handoff linked as historical implementation authority. Add this audit as supplemental current-main evidence and regenerate the feature index.

## Piner F0 consequence

After this registry reconciliation is merged to canonical main, Piner/Home may treat recurring commercial owner contracts as locally integrated rather than a missing implementation prerequisite.

That does **not** make Piner F0 executable by itself. The critical remaining owner blocker is still `learner-journey`: current Piano repertoire progress is valid Path-native evidence but current main does not yet expose the approved cross-Path versioned Journey owner contract/read.

The safe sequence remains:

```text
commercial status reconciliation
        -> Journey owner readiness/implementation
        -> Journey F0 member read
        -> Home F0 deterministic resolver
        -> fresh current-main pino-web Piner reconstruction
```

## Final audit disposition

`recurring-learning-commercial-spine`: **IMPLEMENTED / LOCAL_INTEGRATED — PASS**. Full repository verification remained green after registry/index reconciliation.

Production state: **NOT AUTHORIZED by this audit**.
