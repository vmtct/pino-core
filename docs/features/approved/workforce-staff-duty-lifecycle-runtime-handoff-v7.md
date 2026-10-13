---
title: Workforce Staff Duty Lifecycle Runtime Handoff v7
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-staff-duty-lifecycle
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved PAP-461 Space-aware extension; PAP-467 migration and compatibility closure
parent_spec: docs/features/approved/workforce-staff-duty-lifecycle.md
completed_predecessor: docs/features/approved/workforce-staff-duty-lifecycle-runtime-handoff-v6.md
---

# Workforce Staff Duty Lifecycle Runtime Handoff v7

## Purpose

Authorize the DEV portion of PAP-467 to converge historical active legacy `TEACHER -> SESSION` operational-role rows into the canonical RunningClass responsibility model without rewriting historical role truth or guessing ownership. Release, Production mutation/reconciliation, Staff/Manager Production E2E, and cleanup remain outside DEV authority.

## Scope

Add an explicit BO-private compatibility bridge for one existing active ShiftAssignment at a time. The bridge reads active legacy Teacher Session rows, validates their current canonical Session/RunningClass/Center/date/Shift context, converges them into active `TEACHER` RunningClass responsibilities, and records immutable legacy-to-canonical provenance. Existing PAP-463 resolver, PAP-464 SHIFT_SPACE materialization, PAP-465 TOS projection, PAP-466 BO projection/exception behavior, and PAP-485 finalized coverage semantics remain canonical consumers.

## Non-goals

No automatic schema-time ownership inference; no destructive legacy-row rewrite/delete; no second assignment or learning-owner authority; no generic migration endpoint; no TEACHING_ASSISTANT synthesis from legacy Teacher rows; no inferred Session Space; no DutyInstance materialization inside the bridge; no source-obligation completion mutation; no checkout-exception semantic change; no release, D1 Production mutation, or Production E2E under DEV.

## Dependencies and prerequisites

PAP-462, PAP-463, PAP-464, PAP-465, and PAP-485 must already be integrated on canonical `main`. PAP-466 may remain an independently review-ready projection because the PAP-467 bridge writes only canonical Workforce responsibility/provenance state already consumed by PAP-463/PAP-464. The current worktree must enter through `WFM-DUTY` with care/material-edit guard PASS.

## Module and ownership boundary

Workforce owns ShiftAssignment, legacy operational role rows, canonical RunningClass responsibility, bridge provenance, authorization, command replay, and bridge audit. Delivery owns RunningClass/Session/LearningSpace facts; the bridge may validate Session foreign references but must not mutate Delivery. Participation/Learning Owner remains separate and is not changed by migration.

## Persistence and migration

Add one append-only provenance relation keyed by the legacy role assignment ID and pointing to the canonical RunningClass responsibility. Migration must not backfill business ownership automatically. Insert guards must prove: active legacy `TEACHER/SESSION`; active canonical `TEACHER` responsibility; same ShiftAssignment; Session RunningClass equals responsibility RunningClass; exact Center/workDate; non-cancelled Session; and finalized assignment coverage when bounded. Provenance rows are immutable and undeletable.

## Compatibility bridge contract

The explicit command accepts one active ShiftAssignment plus canonical command replay evidence. It fails closed unless every active legacy Teacher Session row for that assignment is convertible. Each legacy Session must resolve deterministically through its immutable replacement ancestry to a root Session carrying the canonical RunningClass, while the current target remains inside exact Center/workDate/ShiftTemplate/finalized coverage. Standalone replacement leaves with `runningClassId=null` are supported only through that root lineage; a lineage with no canonical RunningClass fails closed. Multiple legacy rows for the same RunningClass converge to one responsibility. Existing same-assignment canonical Teacher responsibility may be reused only when its context matches. Any active Teacher authority for the same RunningClass/workDate on another ShiftAssignment is an ambiguity and blocks migration.

Legacy rows remain untouched and queryable after convergence. The durable provenance relation explains which historical row produced/reused which canonical responsibility. Repeated exact requests return the same canonical result through command receipts without duplicate responsibility, provenance, or audit effects.

## Access and trust boundary

Expose the bridge only through the existing private Workforce planning transport. Require BO surface authorization plus existing `workforce.assignment.assign` permission scoped to the ShiftAssignment Center. Staff/public callers receive no migration capability. The caller supplies only a ShiftAssignment ID; RunningClass identity is derived from canonical legacy Session facts.

## Lifecycle and time

Only ACTIVE ShiftAssignments and ACTIVE legacy Teacher roles are eligible. Cancelled Session, wrong Center/date, missing RunningClass, outside-ShiftTemplate timing, or outside finalized assignment coverage fails closed. Later cancellation remains owned by existing ShiftAssignment/role/responsibility lifecycle. Bridge provenance remains historical and immutable.

## Mutation safety, idempotency and concurrency

Create missing RunningClass responsibilities, provenance rows, bridge audit events, and command receipt in one D1 atomic batch. Database uniqueness and bridge insert guards are authoritative against concurrent/conflicting ownership. Application prechecks improve diagnostics but do not replace protected D1 invariants. Exact replay is keyed by the established command receipt contract; changed requests under the same idempotency key conflict.

## Audit and provenance

When a canonical RunningClass responsibility is newly created, preserve the existing assignment audit event taxonomy for that responsibility. Each new legacy mapping emits a bounded compatibility-bridge audit event naming legacy role, canonical responsibility, ShiftAssignment, and RunningClass only; do not copy sensitive or unrelated source payloads.

## Policy and configuration implications

Legacy compatibility convergence is an `INVARIANT` plus an authorized Manager/Founder `OPERATIONAL_DECISION`; it is not Founder-editable Policy Center state. No deployment config or new policy key is introduced.

## Errors and observability

Return stable validation/conflict outcomes through existing Workforce transport error mapping. Fail closed on no eligible legacy Teacher rows, missing RunningClass, invalid Session context, conflicting legacy/canonical Teacher authority, stale/changed replay, and protected D1 bridge guard failures. Do not return raw SQL or internal stack detail.

## Required tests

Cover successful legacy bridge with unchanged legacy history and durable mapping; exact replay without duplicates; private authorization denial; missing RunningClass; cancelled/wrong Center/date/outside coverage rejection; conflicting Teacher authority on another ShiftAssignment; D1 mapping-guard protection; downstream PAP-463 resolver compatibility; and regression execution of PAP-464 shared-Space dedupe plus existing F0/F1/F4/F5 and checkout-exception suites. Update PAP-93/PAP-94 expectations only when an existing assertion is stale and never by weakening an invariant.

## Validation commands

Run focused weekly planning/bridge tests, PAP-463 resolver, PAP-464 Space-instance, PAP-465 Space-board, F0/F1/F4/F5 duty suites, checkout-exception tests, TypeScript, changed-file lint, migration portability, feature contracts, module boundaries, drift protocol, `git diff --check`, exact-head GitHub CI, and the PAP-507 review-chain policy applicable at candidate time.

## Rollout and rollback safety

The schema change is additive and contains no automatic data backfill. A future governed Production operation may invoke the explicit bridge per eligible ShiftAssignment and reconcile evidence before/after. Rollback before Production use removes unshipped command/code; once provenance exists, rollback must preserve migrated history rather than deleting bridge rows.

## Implementation stop conditions

Stop if migration would require guessing a RunningClass, choosing between conflicting staff/assignments, mutating legacy role history, changing Session/LearningSpace truth, bypassing current authorization, introducing a second completion/assignment authority, weakening PAP-485 coverage invariants, or performing release/Production work under DEV.

## Definition of Done

DEV stops at truthful `Review + Sprint In Progress` with a clean current-main-derived candidate, additive migration and provenance contract, focused/adversarial compatibility tests, exact-head CI, and current PAP-507 review disposition satisfied. Merge/release/Production reconciliation and Production E2E remain downstream authorities.

## Independent audit

The fresh pre-main reviewer must bind the immutable candidate and verify legacy history preservation, fail-closed ambiguity handling, database-protected mapping/context invariants, replay/idempotency, existing Access scope, PAP-463/PAP-464 downstream compatibility, absence of automatic Production migration, and no regression to F0/F1/F4/F5 or checkout-exception authority.
