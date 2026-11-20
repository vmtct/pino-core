---
title: Student Birth Profile Editing
document_type: FEATURE_SPEC
feature_id: school-student-birth-date
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: IN_PROGRESS
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved bounded DOB edit under PAP-1791 #25621 and PAP-1787 #45716, Epic PAP-1365 / SCH-STUDENT-MGMT
surfaces: pino-core, pino-team-os
related_adrs:
  - docs/adr/0003-d1-transaction-boundary.md
  - docs/adr/0005-identity-foundation.md
code_modules:
  - src/modules/identity
  - src/modules/access-control
  - src/transport/bo/learner-lifecycle-transport.ts
---

# Student Birth Profile Editing

## Scope classification

A bounded School product capability for editing DOB fields on an existing Student Profile. Core owns the command; BO presents a three-box editor. This does not own Student creation, Parent links, status, archive lifecycle or broad profile editing.

## Intent

Allow an authorized operator to correct or complete DOB data without inventing unknown date parts or writing each component independently.

## Behavior

The BO field is one “Sinh Nhật” row containing adjacent DD, MM and YYYY boxes. Empty values remain null. On save, the caller sends one nullable tuple, explicit Core precision and expectedVersion.

Approved mapping in PAP-1787 #45716:
- All boxes empty => all components null, precision UNKNOWN.
- Year only => month/day null, precision YEAR_ONLY.
- Year and month => day null, precision YEAR_MONTH.
- All three => precision FULL_DATE.
- Reject non-contiguous partials (day without month/year or month without year). Never synthesize missing parts.

Core validates that the tuple matches the explicit precision and validates supplied ranges/calendar dates. It atomically replaces all DOB columns. This is a correction writer, not the existing one-way enrichBirthPrecision operation.

## Domain Rules

- Core Identity owns StudentProfile, its canonical ID, DOB, precision and version.
- UNKNOWN requires all components null. YEAR_ONLY, YEAR_MONTH and FULL_DATE must satisfy the canonical validator.
- The write is one Center-scoped command. Server checks selected Center, effective student.birth_profile.edit capability, current Student affiliation, non-Archived status and expectedVersion.
- Existing student.profile.edit remains name-only, with no fallback or implicit expansion.
- No Founder/global bypass: Founder writes require the same explicit effective Center capability.
- Success increments version and atomically appends identity.student_updated with changed fields, selected Center and precision. Audit excludes raw DOB values.
- Invalid, unauthorized, missing, archived or stale requests make no partial write.

## UX Implications

- BO renders the three nullable inputs in one property row with placeholders dd, mm, yyyy and widths fitting four digits.
- Field remains local-only until Core integration. Loading/saving/error/conflict/readback behavior belongs to PAP-2219. Quick View Drawer stays read-only.
- UI must not coerce invalid partial input, fill placeholders as values, or claim persistence without successful Core readback.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Core Identity owns StudentProfile and canonical student_profile IDs. DOB and precision already persist in student_profiles columns; no new entity, mapping or migration is needed. BO consumes Core's authorized StudentProfile projection.

### F2. Access Control, Actor Context, and Trust Zone

- Actors: authenticated BO operators with selected Center and explicit Center-scoped capability; no public, Parent, member, Staff/TOS or HO route.
- Trust zone: private BO transport to Core.
- Permission: student.birth_profile.edit, BO mutation, CENTER_ONLY. Existing student.profile.edit remains name-only.
- Core resolves principal and authorizes permission/scope. Identity service independently checks current affiliation and CAS. UI visibility is not authorization.
- Deny unauthenticated/missing Center, ineffective permission, wrong affiliation, missing Student, Archived Student, malformed precision/date and stale version. No implicit Founder bypass.

### F3. Lifecycle and Time

DOB is mutable profile data, not a lifecycle state. Student lifecycle is unchanged. Audit time uses the existing Core UTC clock. Archive/delete/intake void are outside scope.

### F4. Mutation Safety, Idempotency, and Concurrency

One Core command replaces year/month/day/precision. Reuse validateBirthProfile, D1AtomicWriter, CAS version and transactional audit. SQL write predicate enforces expected version, current Center affiliation and non-Archived status. Clear-to-UNKNOWN is one atomic update. Stale/replayed edits conflict and require refetch; no component PATCH.

### F5. Audit and Change Provenance

Emit identity.student_updated with changedFields, Center and before/after precision only; do not include exact DOB values. Actor and timestamp come from RequestContext and Core clock.

### F6. Policy, Configuration, and Decision Ownership

- INVARIANT: tuple/precision consistency, explicit nulls, Center authorization, current affiliation, CAS and audit.
- POLICY: NOT_APPLICABLE; no configurable business policy.
- OPERATIONAL_DECISION: NOT_APPLICABLE; no lifecycle decision.
- DEPLOYMENT_CONFIG: NOT_APPLICABLE; no environment-specific behavior.

### F7. Errors, Observability, and Operational Failure

Invalid body/precision/calendar date returns 400. Missing permission or foreign affiliation returns 403. Missing Student returns 404. Archived or stale returns 409. Profile and audit commit atomically. Do not log DOB values; use canonical error mapping and request correlation.

## Acceptance Criteria

- All four approved precision shapes save atomically and read back with nulls preserved.
- Day-only and month-without-year payloads are rejected without changing profile version or audit.
- Invalid date, stale version, wrong Center, absent permission and Archived state produce defined errors and no partial write.
- New permission is BO-only and CENTER_ONLY; no role grant or Staging D1 mutation is included.
- Existing name, intake, gender and Parent behavior stays unchanged.
- PAP-2219 integration shows pending/success/conflict/error and reload readback; Table and Quick View Drawer remain out of scope.

## Non-goals

Student status transitions, archive/restore, intake void, Parent/Guardian linking, Student creation, gender, audit read projections, Table/Drawer changes, role assignments, staging ACL/D1 admission, merge/deploy or Production. No underage policy is introduced.

## Technical Readiness

Canonical columns, precision enum, validator, clock, atomic writer, expectedVersion and audit infrastructure exist at Core main. A dedicated Center-only permission is required. No migration is needed. Founder precision mapping is recorded in PAP-1787 #45716; broader DOB writer admission is PAP-1791 #25621.

## Related

Epic PAP-1365 · Student Management / SCH-STUDENT-MGMT; PAP-1787 · Student DOB atomic writer; PAP-2219 · Student Full Detail; PAP-1791 #25621; docs/platform-foundations.md; docs/feature-governance.md; docs/features/approved/tos-access-control.md.
