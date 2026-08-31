---
title: Participation Attendance Visit Diary Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: participation-attendance-visit-diary
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Participation Attendance Visit and Classroom Diary feature
parent_spec: docs/features/approved/participation-attendance-visit-diary.md
---

# Participation Attendance Visit Diary Runtime Handoff v1

## Purpose

Authorize Slice C Registration, Booking, resolved participation, Attendance, Visit, Classroom Diary, Learning Owner, settlement, and first-attendance identity/Membership promotion after Slices A/B are locally integrated.

## Scope

Implement bounded schemas/state machines and public/member/staff contracts for the exact parent-spec concepts, including MM/YYYY precision, sponsor/intended participant separation, Enrollment-derived expected roster, trusted Attendance settlement, one Visit interval, one Diary obligation, and promotion provenance.

## Non-goals

No regular Premium Booking, attended/no-show Booking authority, fake Student/sibling identity, Open Studio Pass policy, payment accounting, Journey mastery, Workforce timekeeping, free/premium Attendance fields, generic participation God Entity, UI, remote migration, or deployment.

## Dependencies and prerequisites

Slices A/B must expose locally integrated Session/capacity, Student/Guardian/Membership, Subscription/unit/Enrollment, Path, Policy, and Specialty contracts. Member authentication, Access Control, Workforce StaffMember, audit/errors/time are required application contracts.

## Module and ownership boundary

Participation owns Registration, Booking, resolved participation decision, Attendance, Visit, Diary, and Learning Owner relation. It orchestrates but does not own Student/Membership, commercial ledger, Session/capacity, StaffMember, or Policy persistence.

## Canonical model and contracts

Registration stores intended participant identity and DOB precision, guardian/contact, target Session, source, sponsor Membership where applicable, capacity reservation, arrival time, lifecycle/revision, and resolved Student/provenance. Lifecycle: `SUBMITTED -> CONFIRMED | REJECTED | CANCELLED | EXPIRED`, with confirmed state independently able to settle PRESENT/ABSENT; no-show is participation outcome, not promotion.

Booking stores canonical Student/Session, approved basis, request source, lifecycle `REQUESTED -> CONFIRMED | REJECTED | CANCELLED | EXPIRED`, capacity/Pass/access references and revision. It has no attended status.

`SUBMITTED` Registration and `REQUESTED` Booking are non-capacity-bearing requests. Only `CONFIRMED` grants dated reservation authority. Registration identity resolution is separate provenance and does not add a lifecycle state or independently grant/release capacity.

Session Participation is materialized only for resolved actual/discretionary context and records Student/Session, exact basis, Registration/Booking/Enrollment provenance, commercial/capacity/access decision references, effective Policy version, and settlement state. Enrollment-derived expected roster stays projected.

Attendance is unique Student/Session, exactly `PRESENT | ABSENT`, optional late/left-early/note, source Participation, submit/correction version/provenance. Visit is a Student/Center check-in/out interval with at most one open row. Diary is unique qualifying Participation/Student/Session obligation and versioned learner-delivery content; Learning Owner is exactly one canonical StaffMember per qualifying Session.

### Attendance / Classroom Diary correction closure

Classroom Diary lifecycle is `ACTIVE | VOIDED`. Existing and newly completed Diaries are `ACTIVE`; a `VOIDED` row is preserved historical narrative and is excluded from current PRESENT projections. A normal Diary content correction is allowed only while `ACTIVE`.

An Attendance outcome correction is one idempotent, optimistic-concurrency application transaction over both records. `PRESENT -> ABSENT` requires the matching active Diary and both expected versions, voids that Diary before changing Attendance, and appends `learning.classroom_diary_voided` plus Attendance-correction audit. `ABSENT -> PRESENT` requires a complete Diary payload, changes Attendance first, then either creates the missing active Diary or restores the same voided row with the supplied payload, and appends `learning.classroom_diary_restored` when restoring. A same-status correction may update Attendance metadata but does not change Diary lifecycle.

Outcome correction never creates another Participation, re-settles a Service Unit or Pass, changes an Open Studio Claim from `CONSUMED`, or reverses identity, Guardian, Membership, Registration resolution, or Visit history. `house_memberships.source_attendance_id` remains immutable causal provenance even if current Attendance truth is later corrected. Database guards reject an active Diary without PRESENT Attendance and reject `PRESENT -> ABSENT` while an active Diary remains.

Commands: submit/confirm/reject/cancel Registration; request/confirm/reject/cancel Booking; resolve Participation; check in/out/correct Visit; submit/correct Attendance; assign/change Learning Owner; complete/correct Diary; settle Attendance; promote qualifying Registration Attendance. Queries: registration/booking status, expected/resolved roster, participation explanation, attendance/visit/diary learner-safe and staff projections.

## Persistence and migration

Slice C creates the target tables after retiring `lead_public_registrations` and replacing its receipt trigger in Slice A. Migration `0043_session_learning_owner_authority.sql` materializes one `session_learning_owners` row per governed Session, links it to canonical Workforce StaffMember, blocks deletion, and makes Diary owner equality a database invariant. A pre-0043 Diary is backfilled only from its exact stored Session/Staff owner with `assignment_source=MIGRATION` and no fabricated actor; if one historical Session contains multiple distinct owners, the Session primary key makes migration fail instead of choosing one silently. Operator assignment/change uses authenticated Access actor provenance and an internal command marker so competing optimistic writes cannot leave ghost receipt/audit state. Constraints also protect DOB precision, lifecycle enums, Student/Session Attendance uniqueness, open Visit uniqueness, Diary obligation uniqueness, and source/reference shapes. Corrections preserve version/history or explicit correction rows; no hard deletion of learning truth.

## Access and trust boundary

- Public Registration is bounded/rate-protected and cannot read private roster or promote identity.
- Parent/member requires authenticated Parent + Guardian for existing Student; sibling/guest remains Registration.
- Staff operations require exact keys: `session.participation.manage`, `session.attendance.submit`, `student.arrival.manage`, `session.evidence.submit`, `session.roster.view`, and where needed `student.profile.view`, each with canonical scope/context.
- Learning Owner assignment/change is exclusively a BO management action under `session.learning_owner.manage`; TOS may read the canonical owner as a readiness fact but cannot mutate it.
- Learning Owner status and TOS visibility do not substitute for authorization.

## Lifecycle and time

Registration/Booking reservation lifecycle, Session occurrence, Attendance fact time, Visit interval, Diary author/completion/correction, and record time remain separate. Center timezone governs local operational date; stored instants are unambiguous. Historical facts survive commercial/guardian/booking changes.

## Mutation safety, idempotency, and concurrency

Use shared finite batch boundaries. Booking/Registration confirmation includes final hard-capacity admission. Attendance settlement atomically creates/resolves Participation, Attendance, unit/Pass settlement, Diary obligation, audit, and receipt. First qualifying Registration PRESENT additionally resolves identity/Guardian/Membership and Visit linkage. Retries converge; different payload under the same key conflicts. Check-in never creates Attendance. ABSENT creates no fake Diary narrative.

## Audit and provenance

Events: `REGISTRATION_SUBMITTED|CONFIRMED|REJECTED|CANCELLED`, `BOOKING_REQUESTED|CONFIRMED|REJECTED|CANCELLED`, `PARTICIPATION_RESOLVED`, `STUDENT_CHECKED_IN|CHECKED_OUT|VISIT_CORRECTED`, `ATTENDANCE_SUBMITTED|CORRECTED`, `LEARNING_OWNER_ASSIGNED|CHANGED`, `CLASSROOM_DIARY_COMPLETED|CORRECTED`, `REGISTRATION_IDENTITY_PROMOTED`. Include bounded source/basis/consequence/policy/session/time/reason/correlation evidence and minimize PII.

## Policy and configuration implications

This slice consumes approved eligibility/settlement policy snapshots from owning commercial/Open Studio contracts. It introduces no additional editable stream. Attendance/Visit/Diary invariants are not policy; staff decisions are operational; bindings/rate-limit infrastructure are deployment config.

## Team Surface Decision

```yaml
surface: DUAL
primary_device: MOBILE
tos:
  app_family: PINORIA
  entry_context: authorized Reception / center-wide operational context with materialized Session and learner roster
  footer_items: []
  theme: inherited PINORIA
  primary_action: Visit check-in/out and Session Attendance submission as separate explicit actions
  capture_requirements: [Visit never implies Attendance, PRESENT requires canonical Session Learning Owner and Syllabus-backed Diary obligation, offline-safe draft UX may not become canonical until server commit]
bo:
  sidebar_group: Learning
  subnavigation: Participation and Learners
  primary_layout: QUEUE
  primary_action: assign or change canonical Session Learning Owner with optimistic version and reason
shared:
  permission_context: exact session/student keys plus canonical scope/context
  cross_domain_links: Student, Session, Enrollment, Subscription, StaffMember, LOP_HOC pedagogy
founder_layout_review: APPROVED
```

The Founder-approved Team Surface Doctrine now supplies UI authority for this split: Reception/center-wide operational Attendance and Visit actions inherit the `PINORIA` TOS family, while mentor-facing `LOP_HOC` remains pedagogy-only. Canonical Session Learning Owner assignment/change is a BO management queue action and is never a Reception or mentor mutation. `LOP_HOC` may display Attendance as a read-only fact and may own Journal/Evidence/Classroom Diary pedagogy; it must not expose learner Visit check-in/out or Attendance mutation controls. This presentation amendment does not move canonical Attendance, Visit, Diary, Learning Owner, permission, settlement, or audit authority out of Core.

## Errors and observability

Use `PARTICIPATION_INVALID_BASIS`, `PARTICIPATION_DUPLICATE`, `ATTENDANCE_DUPLICATE`, `VISIT_ALREADY_OPEN`, `LEARNING_OWNER_NOT_ASSIGNED`, `LEARNING_OWNER_CONFLICT`, and `LEARNING_OWNER_STALE_VERSION`, plus shared hard-capacity/commercial and existing validation/forbidden/stale/idempotency/dependency errors. Trace source-to-settlement without leaking child/contact/diary content.

## Required tests

Cover all Registration sources and DOB precision; sibling/sponsor separation; state machines; regular roster without Booking; every basis and bounded consequence; capacity races; one Attendance; PRESENT/ABSENT settlement; pause/non-delivery cases; open Visit races and multi-Session visit; check-in-not-Attendance; one Learning Owner/Diary obligation; ABSENT no narrative; atomic first-attendance promotion; retries/receipt conflicts; correction history; permission/scope/guardian/public redaction; legacy trigger absence; fresh migration/integrity.

## Validation commands

Run full `npm run verify`, fresh migrations, feature validators, and slice-specific transaction/concurrency/public-contract tests. No remote mutation is authorized.

## Rollout and rollback safety

Slice C follows locally integrated A/B. Cutover requires legacy route/read removal proof, no stale receipt trigger, empty mock target data or separately verified reset, preserved history/platform checks, and independent audit. Production needs separate backup/traffic authorization.

## Implementation stop conditions

Stop if prerequisites are not locally integrated; a flow needs Booking as Attendance, check-in promotion, fake sibling identity, new Attendance status, generic JSON consequence, non-atomic cross-database write, unapproved policy, or unexpected preserved dependency.

## Definition of Done

Slice C contracts/schema/tests are locally integrated with deterministic promotion/settlement, exact permissions, privacy, no legacy semantic dependency, passing verification, and no unresolved P0/P1 drift.

## Independent audit

A fresh reviewer traces every Registration/Booking/Participation/Attendance/Visit/Diary invariant through schema, commands, audit, permissions, and tests before merge or environment mutation.
