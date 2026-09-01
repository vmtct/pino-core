---
title: Toppi Enrollment Management
document_type: FEATURE_SPEC
feature_id: toppi-enrollment-management
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved Toppi enrollment, level-package, placement, and renewal contract
surfaces: pino-core, pino-team-os, piner
related_adrs: docs/adr/0037-pino-umbrella-canonical-ownership-and-toppi-boundary.md, docs/adr/0038-shared-child-learner-and-toppi-enrollment-v1.md, docs/adr/0039-child-open-studio-and-toppi-acquisition-boundary.md
code_modules: src/modules/toppi, src/transport/bo
---

# Toppi Enrollment Management

## Bounded runtime implementation status

Runtime v1 is merged and staging-validated: migration `0044`, Identity-owned learner eligibility, the dedicated Toppi module, Delivery Slots/capacity, DRAFT Enrollment/LevelPackage/Placement creation, exact `+12 PURCHASED` ledger state, initial activation, atomic placement transfer, deterministic DRAFT successor preparation, command receipts/audit, Center-scoped BO authorization, and canonical Team OS staging wiring are proven. Successor activation remains fail-closed.

The feature remains `PARTIAL / IMPLEMENTING`. Runtime handoff v2 now governs the next slice: Toppi-native Session/Attendance/LearnerUnit settlement, shared Center closure interpretation, PRESENT/ABSENT consumption, and deterministic Unit-12 Level completion. Mandatory-break successor activation, Pause, makeup execution, renewal grace, WeeklyUnit/TOS teaching execution, Assessment, Specialty, parent projections, and production promotion remain deferred.

## Intent

Provide the canonical paid-learning spine required to enroll a shared child learner into Toppi, place the learner into a recurring physical slot, track deterministic 12-unit Level progress, and prepare/activate renewal into the successor Level.

The first product surface is the Toppi workspace in PINO Team BO. BO is an operator surface only; Core owns every canonical mutation and projection.
## Behavior

BO operators can:

- search/select an existing shared StudentProfile and see guardian context;
- create a Toppi Enrollment for one Program and initial Level placement;
- assign or transfer the Enrollment to a Toppi Delivery Slot subject to capacity;
- inspect Program, Stage, Level, unit progress, package status, placement, projected completion, and renewal state;
- prepare a successor renewal package for the deterministic next Level;
- activate the successor only after the mandatory one-qualifying-operating-week break;
- pause, cancel, or correct enrollment/package/placement state through explicit governed commands.

The feature must support rolling admission. No cohort start date is required.

## Domain Rules

### Shared learner identity

Toppi references canonical `StudentProfile`; it does not create a duplicate Toppi learner identity. Enrollment creation requires an ACTIVE StudentProfile with at least one ACTIVE GuardianRelationship unless a later approved exception policy says otherwise.

### Programs and Levels

Programs are exactly `CONFIDENT_COMMUNICATION` and `LANGUAGE_FOUNDATION` in v1. Each has independent Levels 1..10 and a derived ProgramStage. Level 1..5 derives InstructionalBand `FOUNDATION`; Level 6..10 derives `DEVELOPMENT`.

`ToppiProgramCode` is the canonical stable Program identity/owner key in v1. Both approved codes are active Programs; there is no separate Program UUID, mutable Program row, or independent lifecycle to resolve. TPP-ENR exposes this as a pure owner-resolution domain contract: the current `ToppiProgramCode` + `parseToppiProgram` contract accepts exactly the approved codes and rejects every other value, so no D1 Program lookup is required in v1. Owner consumers such as shared Syllabus must use that contract rather than invent a second Program identity. A future mutable Program catalog must introduce an explicit additive identity/compatibility decision rather than reinterpret existing ProgramCode provenance.
### Enrollment, package, placement

Canonical separation:

```text
StudentProfile
  → ToppiEnrollment
  → ToppiLevelPackage
  → ToppiEnrollmentPlacement
  → ToppiDeliverySlot
```

`ToppiEnrollment` identifies one StudentProfile × Program × Level cycle. `ToppiLevelPackage` owns the 12-unit service entitlement for that cycle. `ToppiEnrollmentPlacement` owns effective recurring seat assignment. `ToppiDeliverySlot` owns Center-local recurring schedule and capacity.

Package lifecycle is `DRAFT | ACTIVE | COMPLETED | CANCELLED`; `SUPERSEDED` is reserved for explicit correction/exception lineage. Ordinary renewal creates a successor package rather than rewriting the predecessor.

### Unit progression

Each Level has exactly 12 qualifying Service Units. Unit ordinal is learner-relative and advances once for each valid regular operating occurrence, whether Attendance is PRESENT or ABSENT.

Authorized Pause and shared Core non-delivery/exclusion create no qualifying unit and no consumption. Valid same-operating-week makeup may recover experience but creates no extra unit or consumption.
### Completion and renewal

Unit 12 completion completes the current Level. Levels 1-9 have deterministic successor Level N+1. Level 10 completes the Program.

After completion, the learner has exactly one qualifying Toppi operating week off before successor activation. The break is learner lifecycle, not CalendarExclusion and not Pause.

A successor package may exist in DRAFT before predecessor completion. It may become ACTIVE only at the first authorized qualifying occurrence after the mandatory break. Without renewal there is no fake absence, no backdating, and no active successor Level.

Competency Assessment does not gate these transitions.

### Schedule and capacity

One ToppiDeliverySlot may contain both Programs and multiple Levels. Capacity authority is physical slot capacity. ProgramStage and InstructionalBand do not reserve separate capacity pools unless later policy explicitly introduces them.

Placement transfer must acquire destination capacity before releasing the source seat and must preserve effective-dated lineage.
## UX Implications

BO uses one shared PINO Team shell with a Toppi workspace. The enrollment surface is desktop-first and may use table + split-view detail + bounded wizard patterns.

The first BO flow is:

```text
Student → Program → Placement Level → Delivery Slot → Review → create DRAFT enrollment/package
```

Staff must never edit current unit/Level as arbitrary fields. Progression changes only through canonical settlement/completion/renewal commands.

The UI may show projected completion, capacity, renewal queue, and cross-domain learner context, but those are Core projections rather than BO-owned truth.

## Team Surface Decision

```yaml
surface: BO
primary_device: DESKTOP
bo:
  sidebar_group: Toppi / Learners
  subnavigation: Students | Enrollments | Renewals
  primary_layout: SPLIT_VIEW
shared:
  permission_context: team.bo.access + Toppi feature permission
  cross_domain_links: StudentProfile / Guardian / PINO House learner context
founder_layout_review: APPROVED
```
## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. Shared `StudentProfile` and GuardianRelationship remain canonical learner/family identity. The Toppi module owns ToppiEnrollment, ToppiLevelPackage, ToppiEnrollmentPlacement, ToppiDeliverySlot, unit-progress records, renewal linkage, Toppi-specific projections, and bounded opaque Enrollment-creation provenance attached to those owner records. Source-domain Participation/Attendance facts remain with their source owners and are never copied into Toppi as new authority.

Existing PINO House Subscription/Enrollment persistence is not imported or queried directly by Toppi. Shared CalendarExclusion/Center contracts are consumed through owning boundaries.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. First runtime surface is authenticated BO. Entry still requires `team.bo.access`; feature reads additionally require `toppi.enrollment.view`, and mutations require `toppi.enrollment.manage`.

V1 feature scope is `CENTER`. Caller-supplied Student/Enrollment/Slot IDs never prove scope. Server authorization resolves the canonical target Center and denies by default.

Student search additionally respects existing bounded student/guardian visibility rules. No guardian contact graph is exposed beyond what the BO contract explicitly needs.
### F3. Lifecycle and Time

COMPLETE. Package, placement, pause, completion, successor preparation, mandatory break, and activation are explicit/effective-dated. Center-local calendar authority is used for weekday/date calculations; record timestamps remain auditable instants.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE. Create, activate, transfer, renew, pause/resume, cancel, and correction commands require idempotency and optimistic revision or equivalent stale-write protection.

Transactions must atomically preserve package/enrollment/placement state, capacity invariants, unit movement/source uniqueness where applicable, and required audit. Retried commands return the prior canonical outcome rather than duplicate records.

`CreateToppiEnrollment` supports bounded optional creation provenance supplied by an approved integration. TPP-OS F0 requires this seam; its only new source type is `OPEN_STUDIO_PARTICIPATION`, carrying an opaque source reference and request/source fingerprint, not copied Attendance or learner PII. When present, TPP-ENR owns a unique source-to-Enrollment link and commits that link in the same D1 transaction as Enrollment, LevelPackage, +12 PURCHASED movement, command receipt, and required audit. Same idempotency identity + same payload replays the canonical result; a reused source with conflicting fingerprint/payload fails closed. TPP-ENR does not decide discovery eligibility or query Open Studio persistence through this seam.

### F5. Audit and Change Provenance

COMPLETE. Material mutations record actor, StudentProfile, Program/Level, Enrollment/Package/Placement target, Center/Slot, effective time, recorded time, reason/provenance, request correlation, and before/after material state where relevant.

Corrections never silently rewrite history; they retain predecessor/supersession lineage and explicit reason.
### F6. Policy, Configuration, and Decision Ownership

COMPLETE.

#### `INVARIANT`

- two Programs and independent Level state;
- Level 1..10, exactly 12 units per Level, deterministic normal advancement;
- one qualifying operating-week break after Unit 12;
- PRESENT/ABSENT regular settlement consumes once; Pause/shared non-delivery does not;
- same-week makeup creates no extra consumption;
- Level 10 completes the Program;
- Enrollment/Package/Placement separation;
- active child learning relationship requires active guardian relationship.

#### `POLICY`

- bounded renewal/seat-continuity grace duration and exception eligibility;
- any future override to standard placement/capacity constraints.

Policy payload semantics belong to Toppi and effective policy history must be versioned. No policy can redefine deterministic historical Level progression without a new approved product decision.
#### `OPERATIONAL_DECISION`

- initial placement Level based on placement assessment/context;
- DeliverySlot assignment/transfer;
- authorized Pause/cancel/correction;
- renewal purchase/preparation timing inside allowed policy.

#### `DEPLOYMENT_CONFIG`

Worker bindings, environment names, staging/prod hostnames, secrets, and migration target databases are deployment configuration and never business policy.

### F7. Errors, Observability, and Operational Failure

COMPLETE. Stable caller-facing failures must distinguish student/guardian ineligible, invalid Program/Level, duplicate active cycle, invalid package transition, slot capacity blocked, invalid effective dates, mandatory-break violation, invalid successor Level, stale revision, unauthorized scope, and dependency unavailable.

Logs and audit redact unnecessary child/guardian PII. Correlation/request IDs join BO command, Core transaction, audit, and projection diagnostics. Projection failure must not fabricate Level, unit balance, package status, or capacity.
## Acceptance Criteria

- BO can create a DRAFT Toppi Enrollment/12-unit package for an eligible shared StudentProfile without creating duplicate learner identity.
- BO can place that Enrollment into an available ToppiDeliverySlot and receive canonical capacity/projection state.
- BO can list/filter enrollments and inspect Program, derived Stage, Level, unit progress, package, placement, projected completion, and renewal state.
- Normal Level completion produces deterministic successor eligibility; no competency approval is required.
- Successor activation before the mandatory break is rejected.
- Level 10 has no successor Level and yields Program complete.
- Slot transfer is atomic with respect to capacity and placement lineage.
- Unauthorized/cross-Center mutations and stale retries fail safely.
- Existing PINO House Subscription/Enrollment behavior remains unchanged.

## Non-goals

- WeeklyUnit/A-B-C authoring or TOS classroom execution;
- competency Assessment/Mid/Final reporting;
- Specialty/intensive participation;
- discovery eligibility, Registration/Attendance interpretation, or conversion-candidate orchestration inside TPP-ENR; child-learner discovery is integrated through TPP-OS/PLT-OPEN-STUDIO, while TPP-ENR may retain only the bounded opaque creation provenance attached atomically to canonical Enrollment creation;
- parent payment/invoice accounting;
- parent-facing Piner Space Toppi UI beyond shared identity direction;
- production migration or activation as part of the governance change.
## Technical Readiness

`PARTIAL / IMPLEMENTING`. Runtime v1 is merged and isolated-staging validated. Runtime handoff v2 is READY_FOR_IMPLEMENTATION for Toppi-native Session/Attendance/LearnerUnit settlement and deterministic Unit-12 completion. Deferred lifecycle/delivery slices remain required before the feature can be considered complete.

Implementation must be additive from current `main`, use a dedicated Toppi module, reference existing shared StudentProfile/Guardian identity through owning contracts, and preserve current PINO House tables/behavior.

The first runtime slice may create/read/manage Enrollment, LevelPackage, DeliverySlot, and EnrollmentPlacement with initial 12-unit purchased balance/projection. Attendance-driven unit settlement, mandatory-break auto-activation, and other downstream features may land as later slices behind the same canonical contract, but must not invent conflicting semantics.

The approved `TPP-OS` F0 integration may extend the existing create-DRAFT service/repository only with the owner-owned optional `creationSource` seam defined above and its additive source-provenance persistence. That extension remains TPP-ENR authority and does not move Open Studio eligibility, Registration, Attendance, or conversion-candidate decisions into the Toppi module.

## Related

- `docs/adr/0038-shared-child-learner-and-toppi-enrollment-v1.md`
- `docs/adr/0039-child-open-studio-and-toppi-acquisition-boundary.md`
- `docs/features/approved/toppi-enrollment-management-runtime-handoff-v1.md`
- `docs/features/approved/member-authentication.md`
- `docs/features/approved/delivery-occurrence-capacity.md`
- `docs/features/approved/policy-center.md`
- `docs/platform-foundations.md`
