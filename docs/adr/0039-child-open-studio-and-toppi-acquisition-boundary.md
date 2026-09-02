# ADR 0039: Child Open Studio and Toppi acquisition boundary

## Status

Accepted

## Context

ADR 0037 deliberately kept PINO House and Toppi Open Studio semantics domain-owned because no identical cross-domain invariant had yet been proven. ADR 0038 later established one shared `StudentProfile` and Guardian relationship graph for child learners across PINO House and Toppi.

The canonical Open Studio runtime now provides a proven child-discovery contract: published Listing, bounded Registration or authorized Student Booking, hard-capacity admission, `EXPLORE` participation provenance, and qualifying Attendance/promotion. Building a second Toppi trial/registration stack would duplicate these child-discovery facts and identity safeguards.

Founder review also narrows Open Studio to child learners with Guardian context. Adult/Afterwork acquisition has materially different identity, booking, and commercial semantics and must remain outside this capability.

A precise ownership amendment is required before Toppi reuses Open Studio discovery.

## Decision

### 1. Open Studio is the shared child-discovery PLG capability

`PLT-OPEN-STUDIO` owns the Open Studio-specific child discovery contract across PINO House and Toppi: Listing/experience classification, PLG eligibility, Pass semantics where applicable, and composition of the canonical Registration/Booking, hard-capacity, `EXPLORE` participation, and qualifying-promotion contracts owned by their respective platform modules.

This shared invariant applies only to child learners with Guardian context or bounded pre-canonical child Registration.

### 2. Discovery occurrence uses the shared Delivery Session compatibility mode

Toppi child discovery does not use a paid-learning `ToppiSession` and does not fabricate a PINO House Path. The canonical materialized occurrence for this bounded discovery flow is the existing `PLT-DELIVERY` `Session`, extended by its owner with an explicit `session_context_kind = HOUSE_PATH | OPEN_STUDIO_DISCOVERY` compatibility contract.

Every pre-existing Session is `HOUSE_PATH` and retains its current required `path_program_id`, Running Class, legacy Syllabus, recurrence, and commercial behavior. `OPEN_STUDIO_DISCOVERY` is a narrow non-recurring discovery mode: `path_program_id = null`, `running_class_id = null`, no legacy `primary_syllabus_id`, and one exact published shared `learning_syllabus_version_id` whose owner resolves through the shared catalog. For TPP-OS F0 that owner must be `TOPPI_PROGRAM` and the owner ID must validate as a canonical TPP-ENR `ToppiProgramCode`.

The discovery Session remains Delivery authority for Center, local/UTC time, Learning Space, lifecycle, and dated hard-capacity state. Registration/Booking, `EXPLORE` Participation, and qualifying Attendance continue to reference that ordinary canonical `session_id` through `PLT-PARTICIPATION`. No Subscription, House Enrollment, Service Unit, Toppi Enrollment, Toppi LevelPackage, `ToppiSession`, or Toppi-native Attendance may be created merely to represent discovery.

For pre-canonical discovery Registration, `PLT-PARTICIPATION` owns a bounded first-PRESENT promotion branch selected from persisted Session context. `HOUSE_PATH` keeps the existing Student + Guardian + Free House Membership + Visit + Attendance + Classroom Diary/Learning Owner semantics. `OPEN_STUDIO_DISCOVERY` resolves/creates shared Student + active Guardian, links the Registration, opens/reuses the Center Visit, and commits `EXPLORE` Participation + `PRESENT` Attendance atomically, but creates no House Membership, no Classroom Diary, and no Session Learning Owner. The discovery Syllabus is acquisition/program provenance only; no Toppi Level/Service Unit/competency evidence is produced.

This is a bounded consumer-compatibility extension, not a general Session ontology merge. Toppi recurring paid learning remains Toppi-native as defined by TPP-ENR.

### 3. Toppi retains Toppi learning and enrollment authority

Toppi continues to own `ToppiProgram`, `ToppiEnrollment`, Level/Stage, LevelPackage and Service Units, recurring Toppi delivery, Toppi-native Attendance/progression where defined, placement, completion, and renewal.

For Toppi v1, `ToppiProgramCode` (`CONFIDENT_COMMUNICATION | LANGUAGE_FOUNDATION`) is the canonical stable Program owner key. There is no separate mutable Program row, UUID, or lifecycle in v1; both approved codes are canonical active Programs. Shared catalog ownership therefore resolves `TOPPI_PROGRAM.ownerId` by validating that stable code through the TPP-ENR domain contract. A later mutable Program catalog requires a separately approved additive identity migration rather than silently changing owner keys.

A Toppi discovery Listing must resolve its intended Program from a published shared Syllabus owned by `TOPPI_PROGRAM`. Discovery does not infer Level, create Enrollment, consume a Toppi Service Unit, or alter Toppi progression.

Qualifying child discovery may be offered for conversion only after canonical Student + active Guardian truth exists. Enrollment creation remains an explicit Toppi operational decision.

### 4. `TPP-OS` is a bounded integration slice

`TPP-OS` may orchestrate the handoff from canonical Open Studio discovery provenance to the existing `TPP-ENR` create-DRAFT Enrollment contract. It may not become a third owner of Registration, Attendance, identity, capacity, or Toppi enrollment state.

When conversion creates paid-learning state, the durable TPP-ENR owner contract must atomically retain the opaque approved creation-source link in the same transaction as Enrollment, LevelPackage, purchased units, command receipt, and required audit. TPP-OS may validate foreign source facts through owner contracts, but it must not commit Enrollment first and append correctness-critical conversion lineage afterward. A retry after an interrupted response must replay the already-committed canonical TPP-ENR result.

The slice must retire after the reusable seams are proven and durable owners can operate without integration-specific authority.

### 5. No automatic enrollment and no canonical Lead prerequisite

Registration, check-in, Attendance settlement, or public form submission never auto-creates a Toppi Enrollment.

This ADR does not create a shared Lead aggregate. CRM/analytics lead projections may be derived from discovery Registration/provenance but remain non-authoritative. ADR 0037's broader future customer-graph direction is not a prerequisite for this child-discovery integration.
### 6. F0 staff conversion is BO-only

The existing `toppi.enrollment.view` and `toppi.enrollment.manage` permissions are canonically BO-only at Center scope. F0 therefore exposes conversion-candidate reads and `Convert to Toppi` mutation only inside the existing Toppi BO workspace.

Candidate reads require BO surface entitlement plus `toppi.enrollment.view` and bounded learner visibility. Conversion requires BO surface entitlement plus `toppi.enrollment.manage`; Core resolves source and target Center context server-side.

No TOS conversion action is authorized by this ADR. A future TOS action requires a separately approved permission/surface contract rather than silently widening BO permissions.

### 7. Afterwork remains outside Open Studio

Adult participants and Afterwork acquisition, identity, booking, payment/deposit, and check-in semantics are outside `PLT-OPEN-STUDIO` and `TPP-OS`.

## Rationale

This reuses a now-proven identical child-discovery invariant while preserving the materially different paid-learning and progression semantics of Toppi. It avoids duplicate Registration/Attendance/identity stacks without turning Open Studio into a generic education or universal PINO acquisition domain.

Restricting F0 conversion to BO preserves the current Access Control surface applicability and avoids permission widening solely for integration convenience.

## Alternatives considered

### Keep a separate Toppi Open Studio registration stack

Rejected because it duplicates child Registration, capacity, participation, promotion, and Guardian safeguards already canonical in Core.

### Move Toppi Enrollment into Open Studio

Rejected. Discovery is not paid learning, and Open Studio must never own Program/Level/Service Unit lifecycle.
### Widen `toppi.enrollment.manage` to TOS in F0

Rejected. Surface applicability is canonical authorization metadata. TOS support needs its own reviewed operational use case and permission contract.

## Consequences

- PINO House and Toppi child discovery may share one Open Studio acquisition shell and canonical participation path.
- Toppi public discovery may have distinct copy/art while using Core Open Studio contracts.
- Toppi paid-learning state begins only at explicit `TPP-ENR` conversion.
- Toppi-specific trial/registration authority is not created for this flow.
- F0 conversion operations are BO-only.
- Afterwork remains a separate adult capability.

## Invariants

1. Open Studio is child-learner PLG, not universal adult acquisition.
2. Registration/Attendance never imply Toppi Enrollment.
3. `TPP-ENR` is the sole Toppi Enrollment/Level/Service Unit authority.
4. Shared Open Studio discovery does not make Toppi recurring learning a Platform domain.
5. Program provenance is server-resolved from canonical published Syllabus ownership using the stable TPP-ENR `ToppiProgramCode` owner key.
6. Toppi child discovery uses only a `PLT-DELIVERY` `OPEN_STUDIO_DISCOVERY` Session with no House Path and no Toppi paid-learning state; its first PRESENT promotion creates shared Student/Guardian + Visit/Participation/Attendance but no House Membership or Classroom Diary.
7. Successful conversion has one atomic TPP-ENR commit boundary that includes creation-source lineage; no post-enrollment correctness write is required from TPP-OS.
8. No direct cross-domain table writes are authorized.
9. F0 conversion is BO-only under existing permission surface applicability.
10. `TPP-OS` is retireable integration authority, not a durable mega-domain.

## Migration / rollout

This ADR authorizes governance and bounded implementation handoff only. It does not authorize production deployment, remote D1 mutation, automatic enrollment, or adult acquisition cutover.

## Supersedes / superseded by

This ADR supersedes ADR 0037 only where it requires Toppi child Open Studio discovery/registration/booking semantics to remain independently domain-owned. ADR 0037 remains authoritative for Toppi learning/commercial bounded ownership, Lead-vs-Registration distinction, modular-monolith boundaries, shared presence, and surface roles.

It complements ADR 0038: shared child `StudentProfile` and Guardian truth remain the identity prerequisite for conversion. No other ADR 0038 Toppi enrollment/progression invariant is changed.