---
title: Toppi Service Unit Settlement Runtime Handoff v2
document_type: IMPLEMENTATION_HANDOFF
feature_id: toppi-enrollment-management
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Toppi Enrollment Management spec and ADR 0038
parent_spec: docs/features/approved/toppi-enrollment-management.md
---

# Toppi Enrollment Management — Runtime Handoff v2

Status: **READY FOR IMPLEMENTATION — TOPPI SESSION, ATTENDANCE, SERVICE UNIT SETTLEMENT**
Feature: `toppi-enrollment-management`
Authority: approved parent spec + ADR 0038; v1 handoff is historical implementation evidence.

## Purpose

Implement the next additive Toppi runtime slice: materialized Toppi delivery occurrences, Toppi-native Attendance, learner-relative Service Units, and deterministic Level completion after Unit 12.

This slice must preserve the domain boundary already fixed by ADR 0037/0038: physical Visit is shared, but PINO House Session/Attendance persistence is not Toppi authority.

## Scope

Implement Toppi-native Session, Attendance, Learner Unit, and Service Unit settlement inside `src/modules/toppi`, plus the minimum TOS day-of contract needed to view a Toppi roster and record PRESENT or ABSENT.
The bounded v2 command/read set includes:

1. materialize a qualifying ToppiSession from one ToppiDeliverySlot and local date;
2. list Center-local Toppi Sessions for an operating date;
3. derive roster eligibility from ACTIVE Enrollment + ACTIVE LevelPackage + effective Placement;
4. settle exactly one Attendance outcome for one Enrollment in one ToppiSession;
5. append exactly one `CONSUME -1` movement for PRESENT or ABSENT regular settlement;
6. create exactly one learner-relative ToppiLearnerUnit ordinal 1..12;
7. atomically complete LevelPackage and ToppiEnrollment when Unit 12 settles;
8. expose correction of PRESENT ↔ ABSENT without changing unit count;
9. reject materialization/settlement when a shared active Center-wide HOUSE CalendarExclusion suppresses delivery.

## Non-goals

This slice does not implement Pause lifecycle, same-week makeup booking/exposure, Specialty, WeeklyUnit/A-B-C execution, Classroom Diary, competency Assessment, renewal grace, parent projection, trial acquisition, automatic future horizon materialization, or production release.

It also does not activate a successor Enrollment. The mandatory one-qualifying-operating-week break resolver remains a later slice; prepared successors remain DRAFT and fail closed.

## Dependencies and prerequisites

V1 Toppi enrollment runtime and migration `0044` are prerequisites. Reuse canonical Center/time-zone, Access, audit, command receipt, shared CalendarExclusion, and opaque-ID infrastructure through owning contracts.

Do not import PINO House Membership persistence, `SubscriptionService`, PINO House `session_participations`, `attendance_records`, `sessions`, `enrollments`, or `subscriptions` as Toppi business authority.

## Required module boundary

Toppi owns `ToppiSession`, `ToppiAttendance`, `ToppiLearnerUnit`, and Toppi settlement rules under `src/modules/toppi`.
Shared Delivery owns Center CalendarExclusion truth. Add or consume an application-level reader for Center-wide delivery closure; Toppi must not query another module's persistence adapter directly or create a competing closure table.

Shared Visit/presence remains separate. A check-in may support ExpectedPresence/arrival UX but never creates ToppiAttendance or consumes a unit.

## Persistence proposal

Add migration `0060_toppi_session_attendance_settlement.sql` with additive tables only. The original handoff reserved `0045`, but current main already owns migrations `0045..0059`; this numbering reconciliation changes no product semantics:

```text
toppi_sessions
toppi_attendance_records
toppi_learner_units
```

`toppi_sessions` represents one physical Toppi occurrence for one DeliverySlot/date. Minimum fields: id, delivery_slot_id, center_id, local_date, scheduled_starts_at, scheduled_ends_at, status, materialization provenance, revision, timestamps.

V2 statuses are `SCHEDULED | DELIVERED | CANCELLED`. A unique `(delivery_slot_id, local_date)` prevents duplicate physical occurrences.

Materialization validates the slot weekday, active Center/slot, Center IANA time zone, and absence of an active same-Center `HOUSE` CalendarExclusion covering the local date.

## Toppi Attendance and learner unit persistence

`toppi_attendance_records` stores Enrollment, ToppiSession, `PRESENT | ABSENT`, recorded actor/time, correction provenance, and version. It does not store commercial balance.

`toppi_learner_units` stores LevelPackage, Enrollment, ToppiSession, Attendance, ordinal 1..12, settled time, and immutable source lineage.

Required uniqueness:

```text
UNIQUE(enrollment_id, toppi_session_id)
UNIQUE(level_package_id, toppi_session_id)
UNIQUE(level_package_id, ordinal)
UNIQUE(attendance_id)
```
Use the existing `toppi_service_unit_movements` ledger from `0044`. Regular settlement appends exactly:

```text
movement_type = CONSUME
quantity_delta = -1
source_type = TOPPI_LEARNER_UNIT
source_id = <learner-unit-id>
```

The existing unique movement-source index plus learner-unit uniqueness must make settlement retry/concurrency safe. Balance remains derived from the append-only ledger.

Database constraints/triggers must reject settlement if the LevelPackage is not ACTIVE, the Enrollment is not ACTIVE, the Session is not a qualifying state, the effective Placement does not map the Enrollment to that Session's DeliverySlot/date, or the package would be consumed below zero.

## Lifecycle and time

ToppiSession local date/time is authoritative for schedule semantics; immutable timestamps remain UTC instants. `scheduled_starts_at` and `scheduled_ends_at` are derived from DeliverySlot local time using the owning Center's IANA time zone.

A regular settlement may occur at/after the scheduled start while Session is `SCHEDULED`, or after a Session is explicitly `DELIVERED`. Cancellation after any Attendance settlement must fail.

Shared HOUSE CalendarExclusion means no qualifying Toppi occurrence. If an exclusion appears before settlement, the occurrence must be cancelled/suppressed without unit consumption. Do not manufacture ABSENT attendance for closure.

## Unit settlement and deterministic completion

For one valid regular occurrence, `PRESENT` and `ABSENT` are commercially identical: each consumes exactly one Service Unit and advances exactly one learner unit.

The next ordinal is derived inside the same transaction from durable package history. Staff cannot submit an arbitrary ordinal.

Ordinals 1..11 leave Enrollment/Package ACTIVE. Ordinal 12 atomically:

```text
append CONSUME -1
create ToppiLearnerUnit(12)
create ToppiAttendance
ToppiLevelPackage ACTIVE → COMPLETED
ToppiEnrollment ACTIVE → COMPLETED
```
Completion requires ledger balance 0 and exactly 12 durable learner units. It must not create or activate Level N+1 in the same transaction.

For Level 10, completion is Program completion. For Levels 1..9, deterministic successor eligibility is a projection; a previously prepared successor may remain DRAFT.

No competency rank, evidence score, Manager approval, or manual Level field participates in this transition.

## Attendance correction

PRESENT ↔ ABSENT correction is versioned, reasoned, and audited, but does not append a second Service Unit movement and does not change learner-unit ordinal because both regular outcomes consume once.

Metadata corrections likewise do not mutate commercial history. A future correction that changes whether an occurrence qualified commercially is outside v2 and requires explicit reconciliation authority.

## Access and trust

Register dedicated Toppi day-of permissions:

```text
toppi.attendance.view    surface TOS   scope CENTER
toppi.attendance.manage  surface TOS   scope CENTER
```

TOS surface authorization remains mandatory. Caller-supplied Center, Session, Enrollment, or Student IDs never prove scope; Core resolves the canonical Center and Enrollment/Session relationship before authorization.

BO may receive bounded read projections later, but BO is not the normal classroom Attendance mutation surface in this slice.

## TOS private contract

Expose the minimum day-of contract through the existing TOS control plane:

```text
GET  /toppi/sessions/day
GET  /toppi/sessions/:id/roster
POST /toppi/sessions/:id/attendance
POST /toppi/attendance/:id/correct
```
Add one deterministic day materialization command for staging/operations:

```text
POST /toppi/sessions/materialize-day
```

It may create only occurrences implied by ACTIVE ToppiDeliverySlots for that Center/date and must be idempotent. It is not free-form session authoring. A closure-suppressed slot/date produces no SCHEDULED Session.

Roster projection contains learner-safe identity, Program, Level, derived Stage/Band, package progress, placement, Attendance state, and whether settlement is currently allowed. It must not expose unrelated PINO House commercial data.

## Mutation safety, idempotency, and concurrency

Materialization, Attendance settlement, and correction require command receipts. Duplicate requests return the prior canonical outcome.

Attendance + LearnerUnit + `CONSUME` + Unit-12 completion + audit must commit atomically through the existing finite D1 transaction pattern.

Two concurrent settlements for the same Enrollment/Session must yield one committed outcome. Two concurrent sessions trying to claim the same next ordinal must not create duplicate ordinals or over-consume the package.

Optimistic versioning applies to corrections and mutable Session lifecycle. Database uniqueness/guards remain the final concurrency authority.

## Audit and provenance

At minimum append stable events for:

```text
toppi.session.materialized
toppi.session.cancelled
toppi.attendance.recorded
toppi.attendance.corrected
toppi.learner_unit.settled
toppi.level_package.completed
toppi.enrollment.completed
```

Audit context includes Center, StudentProfile, Program, Level, Enrollment, LevelPackage, ToppiSession, learner-unit ordinal, Attendance outcome, actor, effective local date, recorded time, request correlation, and correction reason where applicable.
## Errors and operational failure

Add stable caller-facing failures as needed for:

```text
TOPPI_SESSION_INVALID
TOPPI_SESSION_DUPLICATE
TOPPI_SESSION_CLOSED
TOPPI_ATTENDANCE_ALREADY_RECORDED
TOPPI_ATTENDANCE_INVALID_STATE
TOPPI_UNIT_ALREADY_SETTLED
TOPPI_UNIT_EXHAUSTED
TOPPI_UNIT_COMPLETION_INVALID
```

Reuse existing Toppi stale/forbidden/placement/package errors when those concepts apply. Never leak SQL, guardian contact details, or unrelated learner state.

A projection or downstream read failure must fail closed; never fabricate package balance, ordinal, Level completion, or Attendance state.

## Policy and configuration implications

PRESENT/ABSENT consumption, 12-unit completion, same-week makeup non-consumption, and the post-Level break are `INVARIANT` product semantics.

Center time zone and Worker/D1 bindings are deployment configuration. Calendar closure is shared Delivery state, not Toppi policy. This slice adds no generic policy payload.

## Required tests

Cover at minimum:

- one ToppiSession per active DeliverySlot/date and weekday/time-zone derivation;
- active HOUSE CalendarExclusion suppresses materialization/settlement;
- PATH/RUNNING_CLASS exclusions do not become accidental Toppi authority;
- effective Placement controls roster eligibility;
- PRESENT consumes exactly one unit;
- ABSENT consumes exactly one unit;
- duplicate/idempotent replay consumes once;
- concurrent settlement cannot duplicate ordinal or consume twice;
- ordinal progression 1..12 is server-derived;
- Unit 12 atomically completes LevelPackage + Enrollment and leaves ledger balance 0;
- Unit 12 does not activate/create an unintended successor;
- Level 10 completion projects Program complete;
- prepared N+1 successor remains DRAFT after predecessor completion;
- PRESENT↔ABSENT correction changes Attendance version/audit but not unit count;
- Visit/check-in alone never creates ToppiAttendance or Service Unit movement;
- cross-Center and missing TOS permission requests fail before mutation;
- audit and command receipt are atomic with settlement;
- existing PINO House participation/attendance tests remain unchanged and green.

## Validation commands

Run:

```text
npm ci
npm run types
npm run migrate:local
npm run verify:feature-contracts
npm run verify
```

Also run fresh `0001..0060` migrations on an isolated database, targeted Toppi concurrency/settlement tests, TOS transport allowlist tests, and a staging-only end-to-end smoke proving PRESENT/ABSENT consumption and Unit-12 completion.

Do not execute production D1 migrations or production deployment under this handoff.

## Rollout and rollback safety

1. merge this governance/handoff only after feature-contract verification;
2. implement runtime from then-current `origin/main` in a fresh worktree;
3. apply `0060` first to a fresh local DB, then to canonical `pino-core-staging` only after its migration head is verified;
4. deploy the candidate to canonical `pino-core-staging`; do not recreate the retired `pino-core-toppi-staging` silo unless current staging governance separately authorizes temporary isolation;
5. expose the day-of Toppi surface only on staging TeamOS/TOS;
6. seed/materialize synthetic sessions and settle synthetic Attendance using staging-only identifiers;
7. audit ledger, learner-unit, Attendance, Level completion, receipts, and audit rows directly;
8. keep production migration/deploy a separate explicit release decision.
Rollback before production is Worker/code rollback plus cleanup of TPP-ENR synthetic staging fixtures where safe; do not reset or rewrite the shared canonical staging database. Never delete or rewrite production history to undo a settlement release.

## Implementation stop conditions

Stop and return to governance if implementation would:

- reuse PINO House `sessions`, `session_participations`, `attendance_records`, `subscriptions`, or `enrollments` as Toppi canonical persistence;
- make physical Visit/check-in imply Attendance;
- allow competency/evidence to gate Unit or Level completion;
- let BO/client submit arbitrary unit ordinal or Level advancement;
- consume a unit for shared closure, Pause, or an extra makeup exposure;
- activate a successor before the mandatory break resolver is implemented;
- create a second CalendarExclusion authority in Toppi;
- query another module's persistence adapter/table when an owning application contract is required;
- mutate production D1 or deploy production surfaces without explicit release authorization.

## Definition of Done

V2 is locally integrated when migration `0060`, Toppi-native Session/Attendance/LearnerUnit domain/application/persistence, shared closure reader, TOS permissions/transport, idempotent settlement, deterministic Unit-12 completion, audit, and required tests all pass on current `main`.

V2 is staging-validated only after canonical `pino-core-staging` demonstrates: materialize qualifying session → roster → PRESENT/ABSENT settlement → one `CONSUME -1` → learner ordinal advance, plus a synthetic Unit-12 case completing Level with zero ledger balance. Use only synthetic staging data; temporary feature isolation is permitted only when current staging governance requires it.

The overall `toppi-enrollment-management` feature remains `PARTIAL / IMPLEMENTING` because mandatory-break successor activation, Pause, makeup execution, and other deferred slices are still outstanding.

## Independent audit

Before runtime merge, a fresh reviewer must compare ADR 0037/0038, the parent spec, v1 runtime shape, this v2 handoff, migration `0060`, Toppi application services, shared Delivery closure contract, Access/TOS transport, command receipts/audit, and tests.

Any implementation that crosses the PINO House Attendance/Subscription authority boundary, weakens exactly-once unit settlement, or allows Unit-12 completion without durable ledger/learner-unit evidence is a blocking semantic defect.
