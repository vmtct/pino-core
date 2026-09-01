---
title: Toppi Enrollment Management Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: toppi-enrollment-management
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: IMPLEMENTED_BOUNDED
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Toppi Enrollment Management spec
parent_spec: docs/features/approved/toppi-enrollment-management.md
---

# Toppi Enrollment Management — Runtime Handoff v1

Status: **IMPLEMENTED BOUNDED V1 — MERGED AND STAGING VALIDATED**
Feature: `toppi-enrollment-management`
Authority: `docs/features/approved/toppi-enrollment-management.md` + ADR 0038

## Purpose

Implement the smallest additive Core + BO contract that replaces the approved Toppi BO mock Enrollment flow with canonical staging data without changing PINO House production semantics.

The v1 runtime slice covers:

1. shared StudentProfile eligibility lookup;
2. Toppi Program/Level definitions and derived Stage/Band;
3. ToppiDeliverySlot persistence and capacity projection;
4. ToppiEnrollment + ToppiLevelPackage creation;
5. ToppiEnrollmentPlacement creation/transfer;
6. initial 12-unit package balance/progress projection;
7. BO read/write transport for listing, detail, create, and placement;
8. renewal preparation contract sufficient to create a DRAFT successor package/enrollment.

Attendance-driven consumption and classroom execution are explicitly deferred.
## Scope

Implement only the bounded enrollment-management slice: shared learner eligibility, Program/Level derivation, Toppi Delivery Slots, Enrollment/LevelPackage/Placement persistence, initial 12-unit balance, BO projections/commands, and DRAFT successor renewal preparation.

## Non-goals

No Attendance-driven consumption, WeeklyUnit/A-B-C execution, Assessment, Specialty, Toppi web trial cutover, parent payments, production deployment, or destructive migration.

## Dependencies and prerequisites

Consume `member-authentication` / shared StudentProfile+Guardian contracts, `tos-access-control`, `center-identity`, `operating-cycle-foundation`, `delivery-occurrence-capacity`, audit, and command receipts through owning boundaries. Do not import PINO House persistence adapters.

## Module boundary

Create `src/modules/toppi/` with domain/application/infra layers following existing modular-monolith conventions.

Toppi may reference StudentProfile, Guardian, Center, Calendar/occurrence, Access, audit, and command-receipt capabilities only through their application/domain contracts. Do not import PINO House persistence adapters or query their tables from Toppi adapters.

Canonical entity IDs are opaque UUIDs. `ToppiProgramCode` is the explicit v1 exception: it is the stable Program identity/owner key defined by the parent spec, not a UUID-backed Program aggregate.

## V1 domain types

```text
ToppiProgramCode = CONFIDENT_COMMUNICATION | LANGUAGE_FOUNDATION
ToppiLevel = 1..10
ToppiProgramStage = derived(program, level)
ToppiInstructionalBand = FOUNDATION | DEVELOPMENT
ToppiPackageStatus = DRAFT | ACTIVE | COMPLETED | CANCELLED | SUPERSEDED
ToppiSlotStatus = ACTIVE | INACTIVE | ARCHIVED
```

`SUPERSEDED` must not be used for normal renewal.
## Persistence target

Additive tables only; do not rename/drop current learner or PINO House tables.

Minimum v1 tables:

```text
toppi_delivery_slots
toppi_enrollments
toppi_level_packages
toppi_enrollment_placements
toppi_service_unit_movements
```

`toppi_delivery_slots` stores Center, weekday, local start/end, capacity, status, revision, timestamps.

`toppi_enrollments` stores StudentProfile, Program, Level, package reference/lineage, lifecycle/effective context, revision, timestamps. It must not duplicate guardian/contact fields.

`toppi_level_packages` stores Enrollment, standardUnits=12, weeklyCommitment=1, status, predecessor/successor lineage, activation/completion timestamps, commercialReference optional, revision.

`toppi_enrollment_placements` stores Enrollment, DeliverySlot, effective date interval, predecessor placement, transition kind, revision.

`toppi_service_unit_movements` is append-only and initially needs `PURCHASED` and later `CONSUME`; creating a package records exactly +12 purchased units. Keep the schema extensible to approved grant/correction provenance without inventing a transferable universal balance.
## Required database invariants

- Program code is one of the two approved values; Level is 1..10.
- Package standard units are exactly 12 and weekly commitment is exactly 1 in v1.
- One Enrollment references one StudentProfile + Program + Level cycle and one package.
- A StudentProfile may have independent active cycles in different Programs, but not duplicate concurrent active cycles for the same Program/Level.
- Active placement intervals for one Enrollment must not overlap.
- Slot capacity cannot be exceeded by effective placements; transfer acquires destination before releasing source in one transaction.
- Service-unit movement source uniqueness prevents duplicate purchased/consumed movements.
- Balance is derived from append-only movements; do not store a mutable authoritative balance.
- A successor renewal from Level 10 is invalid.
- Ordinary successor Level must be exactly predecessor Level + 1.

Use D1 constraints/triggers/transaction checks consistent with existing Core doctrine; do not rely on an unsafe application read/check/write race.
## Application commands

Initial commands:

```text
CreateToppiDeliverySlot
CreateToppiEnrollment
ActivateToppiEnrollment
TransferToppiEnrollmentPlacement
PrepareToppiRenewal
PauseToppiEnrollment (may remain later slice if shared pause dependency is not ready)
CancelToppiEnrollment
```

`CreateToppiEnrollment` validates shared StudentProfile eligibility + active guardian, Program/Level, slot capacity, and effective date; atomically creates Enrollment, 12-unit DRAFT LevelPackage, +12 PURCHASED movement, and initial placement when requested.

`PrepareToppiRenewal` creates the deterministic successor Level package/enrollment in DRAFT with predecessor lineage. It does not activate service or fabricate dates.

Commands require idempotency keys and canonical audit provenance.
## BO projections

Expose private BO contracts sufficient for the approved prototype:

```text
GET  /toppi/students?query=
GET  /toppi/enrollments
GET  /toppi/enrollments/:id
GET  /toppi/delivery-slots
GET  /toppi/renewals
POST /toppi/enrollments
POST /toppi/enrollments/:id/activate
POST /toppi/enrollments/:id/transfer
POST /toppi/enrollments/:id/renewal
```

Transport naming may follow current BO facade conventions, but path expansion must remain explicitly allowlisted.

Enrollment projection includes learner-safe identity, guardian summary needed by BO, Program, derived Stage/Band, Level, unit progress `0..12`, package status, current slot/capacity, effective dates, projected completion when derivable, next eligible Level, and renewal state.

No endpoint may expose PINO House commercial internals merely because the same StudentProfile also participates there. Cross-domain context is an explicit projection only.
## Access and trust

Register canonical permissions:

```text
toppi.enrollment.view    surface BO   scope CENTER
toppi.enrollment.manage  surface BO   scope CENTER
```

BO surface entry still requires `team.bo.access`. Feature permission never substitutes for the surface gate.

All private transport calls authenticate through the existing BO Access boundary and authorize server-side against canonical Center scope. No Founder email allowlist, client workspace state, or route visibility grants access.

## Audit events

At minimum record stable events for enrollment created/activated/cancelled, package created/activated/completed/cancelled, placement created/transferred/ended, renewal prepared, and privileged correction.

Audit and state must commit atomically where the current transaction/audit pattern requires it.
## Errors and observability

### Stable failure concepts

Runtime must distinguish at least:

```text
TOPPI_STUDENT_INELIGIBLE
TOPPI_GUARDIAN_REQUIRED
TOPPI_PROGRAM_INVALID
TOPPI_LEVEL_INVALID
TOPPI_ACTIVE_CYCLE_EXISTS
TOPPI_SLOT_CAPACITY_BLOCKED
TOPPI_PACKAGE_TRANSITION_INVALID
TOPPI_PLACEMENT_INTERVAL_INVALID
TOPPI_SUCCESSOR_INVALID
TOPPI_MANDATORY_BREAK_REQUIRED
TOPPI_STALE_REVISION
TOPPI_FORBIDDEN
```

Caller-facing messages must not leak unnecessary child/guardian PII or internal SQL details.

## Required tests

Cover domain derivation for ProgramStage/Band, student+guardian eligibility, 12-unit package creation, idempotent retry, duplicate active-cycle prevention, slot capacity/concurrent placement, atomic transfer, Level 10 renewal rejection, deterministic successor Level, authorization/scope denial, audit atomicity, and BO facade allowlisting.
## Rollout and rollback safety

1. land governance/ADR/registry first;
2. branch runtime implementation from then-current `main`;
3. run additive migration only against isolated/local test DB first;
4. integrate BO against a staging Core binding;
5. replace Toppi BO mock reads/writes with canonical staging contracts while keeping explicit staging/prototype labeling until verified;
6. independently audit spec ↔ schema/domain/application/transport ↔ tests;
7. production remains a separate explicit release and migration authorization.

Do not point the current mock staging Worker at production Core. Do not merge prototype browser-state logic as business authority.

## Deferred slices

The following remain governed by the same product semantics but require later implementation slices/spec amendments as dependencies mature:

- Session materialization and Attendance-driven unit consumption;
- shared CalendarExclusion consequence integration;
- mandatory-break occurrence calculation and successor auto-activation;
- Pause runtime if not already available through a reusable contract;
- renewal-grace Policy Center integration;
- WeeklyUnit/TOS classroom execution;
- Assessment, Specialty, and parent-facing Toppi projections.
## Lifecycle and time

Enrollment/Package/Placement use explicit effective dates and immutable record timestamps. Center-local calendar semantics govern recurring weekday/date calculations. DRAFT successor renewal never starts service early; Level activation before the mandatory one-qualifying-operating-week break must fail.

## Mutation safety, idempotency, and concurrency

All external BO mutations require idempotency. Capacity acquisition, Enrollment/Package/Placement writes, purchased-unit movement, command receipt, and required audit must use the established finite transaction model. Stale revisions and concurrent capacity races fail deterministically rather than partially committing.

## Policy and configuration implications

The v1 slice introduces no new generic policy engine. Renewal/seat-continuity grace is a future typed Toppi policy integration; ordinary placement and renewal preparation are operational decisions. Worker bindings, hostnames, database IDs, and environment names remain deployment config.

## Validation commands

Run `npm run verify`, fresh isolated migrations, feature-contract verification, Toppi domain/application/integration tests, and BO private-transport tests. Do not run production D1 or production deployment commands under this handoff alone.
## Implementation stop conditions

Stop if implementation would require reusing PINO House Subscription/Enrollment tables as Toppi authority, creating duplicate child learner identity, changing the two-Program/12-unit/deterministic-Level semantics, inventing competency gating, bypassing guardian eligibility, adding an unapproved policy payload, querying another module's adapter directly, or mutating shared/staging/production data before reviewed migration readiness.

## Definition of Done

The bounded Core schema/domain/application/private BO contracts are locally integrated; all required permissions/audit/receipt paths exist; exact fresh migrations and tests pass; the Team OS staging prototype can replace mock Enrollment reads/writes with the governed Core contract; no production state is changed; registry implementation/readiness is updated only to the level proven by evidence.

## Independent audit

Before merge of runtime code, a fresh reviewer must compare ADR 0038 + parent spec + this handoff against exact migration/schema constraints, domain/application services, Access registry/transport, audit/idempotency, and tests. Any P0/P1 semantic drift returns to reconciliation before merge.
