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

PAP-738 additive Core BO slice: `GET student-visits` and `GET student-visits/:id` accept query fields in `request.body`, with mandatory `centerId`. `POST student-visits/:id/check-out` and `PATCH student-visits/:id` require `student.visit.manage` plus view permission, BO surface authorization, idempotency key, positive expectedVersion, canonical UTC timestamps and a trimmed 8–500 character reason. Same-ID correction cannot reopen or close. `POST student-visits/check-in` remains NOT_READY (409), including for Founder, until selected-student Center membership proof is resolved. Existing TOS transports remain unchanged.

Read query: status OPEN/CLOSED, literal student name/ID `search` (max 120), inclusive `from` / exclusive `to` canonical UTC check-in instants, `sort` checkedInAt/checkedOutAt/studentName, `direction` asc/desc, `offset` 0–100000, `limit` 1–100 (default 25). ID breaks ties. Summary `total/open/closed` is for the entire filtered set, not the page. `asOf` anchors open duration; no overdue count without policy. Identity/Center display values come from owning read contracts, not request labels. Detail has bounded paged audit provenance; missing original facts are never fabricated.

Permission keys are additive code definitions. Existing append-only registry provisioning must run through the authorized control plane before custom roles can enroll; no request-time registry writes or historical role edits. Founder retains the existing protected full-access semantics. Local tests cover real ACL, Center isolation, stable search/paging, stale/concurrent updates, receipts and BO audit source. This handoff does not assert tests passed or PAP-738 deployed.

Implement bounded schemas/state machines and public/member/staff contracts for the exact parent-spec concepts, including MM/YYYY precision, sponsor/intended participant separation, Enrollment-derived expected roster, trusted Attendance settlement, one Visit interval, one Diary obligation, and promotion provenance.

## Non-goals

No regular Premium Booking, attended/no-show Booking authority, fake Student/sibling identity, Open Studio Pass policy, payment accounting, Journey mastery, Workforce timekeeping, free/premium Attendance fields, generic participation God Entity, UI, remote migration, or deployment.

## Dependencies and prerequisites

Slices A/B must expose locally integrated Session/capacity, Student/Guardian/Membership, Subscription/unit/Enrollment, Path, Policy, and Specialty contracts. Member authentication, Access Control, Workforce StaffMember, audit/errors/time are required application contracts.

## Module and ownership boundary

Participation owns Registration, Booking, resolved participation decision, Attendance, Visit, Diary, and Learning Owner relation. It orchestrates but does not own Student/Membership, commercial ledger, Session/capacity, StaffMember, or Policy persistence. The separately approved `TPP-OS` F0 may extend these owner services only with the persisted-Session-mode discovery branch defined below; TPP-OS never writes Participation/Identity tables directly.

## Canonical model and contracts

Registration stores intended participant identity and DOB precision, guardian/contact, target Session, source, sponsor Membership where applicable, capacity reservation, arrival time, lifecycle/revision, and resolved Student/provenance. Lifecycle: `SUBMITTED -> CONFIRMED | REJECTED | CANCELLED | EXPIRED`, with confirmed state independently able to settle PRESENT/ABSENT; no-show is participation outcome, not promotion.

Booking stores canonical Student/Session, approved basis, request source, lifecycle `REQUESTED -> CONFIRMED | REJECTED | CANCELLED | EXPIRED`, capacity/Pass/access references and revision. It has no attended status.

`SUBMITTED` Registration and `REQUESTED` Booking are non-capacity-bearing requests. Only `CONFIRMED` grants dated reservation authority. Registration identity resolution is separate provenance and does not add a lifecycle state or independently grant/release capacity.

Session Participation is materialized only for resolved actual/discretionary context and records Student/Session, exact basis, Registration/Booking/Enrollment provenance, commercial/capacity/access decision references, effective Policy version, and settlement state. Enrollment-derived expected roster stays projected.

Attendance is unique Student/Session, exactly `PRESENT | ABSENT`, optional late/left-early/note, source Participation, submit/correction version/provenance. Visit is a Student/Center check-in/out interval with at most one open row. Diary is unique qualifying Participation/Student/Session obligation and versioned learner-delivery content; Learning Owner is exactly one canonical StaffMember per qualifying Session.

### Bounded `OPEN_STUDIO_DISCOVERY` participation extension

The owner contract branches only from the canonical Delivery Session discriminant; request payload cannot choose the branch. `HOUSE_PATH` retains every existing settlement/promotion/Diary rule unchanged. `OPEN_STUDIO_DISCOVERY` is allowed only for `EXPLORE` Registration/Booking provenance and `NO_SERVICE_UNIT` commercial consequence.

For a confirmed unresolved Registration, the existing first-PRESENT promotion service becomes a discriminated owner operation. Discovery mode atomically: resolves/creates ParentUser and StudentProfile; establishes/reuses active GuardianRelationship; links `registrations.resolved_student_profile_id`; opens/reuses one StudentVisit for the Session Center from trusted arrival/witness provenance; creates one `EXPLORE` SessionParticipation with the Registration source; creates one `PRESENT` Attendance; appends identity/participation/attendance/visit audit plus one command receipt. It creates no `house_memberships`, ClassroomDiary, `session_learning_owners`, Service Unit movement, House Enrollment/Subscription, Toppi Enrollment/LevelPackage, or Toppi Attendance.

The promotion result/receipt is a discriminated union carrying `sessionContextKind`; discovery result has `houseMembershipId=null` and `diaryId=null`. Replay must load the exact Student/Guardian/Visit/Participation/Attendance chain without joining House Membership or Diary. Same key+payload returns the same canonical result; changed payload, a Registration already resolved to another Student, missing/invalid Guardian proof, non-PRESENT/no-show source, or non-discovery Session fails closed.

Canonical result shape is equivalent to `HOUSE_PATH { sessionContextKind, parentUserId, studentProfileId, guardianRelationshipId, houseMembershipId, studentVisitId, participation, attendance, diary } | OPEN_STUDIO_DISCOVERY { sessionContextKind, parentUserId, studentProfileId, guardianRelationshipId, houseMembershipId:null, studentVisitId, participation, attendance, diary:null }`. The request may carry `diary` only as an optional transport field because context is server-resolved: House PRESENT requires it; discovery PRESENT rejects it.

For an already-canonical Student with a confirmed discovery Booking, Participation owns a narrow `settleOpenStudioDiscoveryBookingPresent` command (repository naming may differ without semantic change). It first re-resolves the persisted Session as `OPEN_STUDIO_DISCOVERY`, requires the Booking to be `CONFIRMED`, same Session + Student, and `booking_basis=EXPLORE`, then atomically creates the `EXPLORE` SessionParticipation + `PRESENT` Attendance + audit + command receipt with `NO_SERVICE_UNIT`. It accepts/creates no Diary, Learning Owner, Pass claim, Membership, Subscription/Enrollment, or Toppi paid-learning state. Same idempotency key+payload replays; conflicting Booking/session/student fails closed.

`ParticipationSettlementService.planSettlement` remains an internal finite-transaction primitive and may be composed for discovery PRESENT only after the promotion/attendance owner has verified persisted `OPEN_STUDIO_DISCOVERY`. The generic `settle(PRESENT)` route remains fail-closed without a Diary for House learning and must not become a browser-selectable no-Diary escape hatch.

### Attendance / Classroom Diary correction closure

Classroom Diary lifecycle is `ACTIVE | VOIDED`. Existing and newly completed Diaries are `ACTIVE`; a `VOIDED` row is preserved historical narrative and is excluded from current PRESENT projections. A normal Diary content correction is allowed only while `ACTIVE`.

Attendance outcome correction also branches by persisted Session context. `HOUSE_PATH` keeps the existing coupled Diary transaction: `PRESENT -> ABSENT` voids the active Diary and `ABSENT -> PRESENT` requires/restores a Diary. `OPEN_STUDIO_DISCOVERY` forbids any Diary payload/version and corrects Attendance only, with optimistic version, reason, audit, and receipt; it never creates/voids/restores a Diary or changes the already-established Student/Guardian/Visit/Registration resolution. A same-status correction remains metadata-only.

Outcome correction never creates another Participation, re-settles a Service Unit or Pass, changes an Open Studio Claim from `CONSUMED`, or reverses identity, Guardian, Membership, Registration resolution, or Visit history. For House mode, `house_memberships.source_attendance_id` remains immutable causal provenance even if current Attendance truth is later corrected. Database guards retain the House active-Diary/PRESENT invariant while discovery rows have no Diary to reconcile.

Commands: submit/confirm/reject/cancel Registration; request/confirm/reject/cancel Booking; resolve Participation; check in/out/correct Visit; submit/correct Attendance; assign/change Learning Owner; complete/correct Diary; settle Attendance; promote qualifying Registration Attendance. Queries: registration/booking status, expected/resolved roster, participation explanation, attendance/visit/diary learner-safe and staff projections.

## Persistence and migration

Slice C creates the target tables after retiring `lead_public_registrations` and replacing its receipt trigger in Slice A. Migration `0043_session_learning_owner_authority.sql` materializes one `session_learning_owners` row per governed Session, links it to canonical Workforce StaffMember, blocks deletion, and makes Diary owner equality a database invariant. A pre-0043 Diary is backfilled only from its exact stored Session/Staff owner with `assignment_source=MIGRATION` and no fabricated actor; if one historical Session contains multiple distinct owners, the Session primary key makes migration fail instead of choosing one silently. Operator assignment/change uses authenticated Access actor provenance and an internal command marker so competing optimistic writes cannot leave ghost receipt/audit state. Constraints also protect DOB precision, lifecycle enums, Student/Session Attendance uniqueness, open Visit uniqueness, Diary obligation uniqueness, and source/reference shapes. Corrections preserve version/history or explicit correction rows; no hard deletion of learning truth.

## Access and trust boundary

- Public Registration is bounded/rate-protected and cannot read private roster or promote identity.
- Parent/member requires authenticated Parent + Guardian for existing Student; sibling/guest remains Registration.
- Staff operations require exact keys: `session.participation.manage`, `session.attendance.submit`, `student.arrival.manage`, `session.roster.view`, and where needed `student.profile.view`, each with canonical scope/context. `session.evidence.submit` is additionally required only when a House learning Diary/evidence mutation occurs; discovery first-PRESENT and discovery Attendance correction do not require it because evidence/Diary mutation is forbidden.
- Session authorization is context-discriminated. `HOUSE_PATH` retains `{ centerId, pathId, runningClassId? }`; `OPEN_STUDIO_DISCOVERY` uses `{ centerId }` only because no canonical House Path exists. GLOBAL/CENTER grants may authorize according to existing permission scope rules; a PATH-only grant cannot match a discovery Session. No Toppi enrollment permission is introduced for Reception/TOS participation.
- Learning Owner assignment/change is exclusively a BO management action under `session.learning_owner.manage`; TOS may read the canonical owner as a readiness fact but cannot mutate it.
- Learning Owner status and TOS visibility do not substitute for authorization.

## Lifecycle and time

Registration/Booking reservation lifecycle, Session occurrence, Attendance fact time, Visit interval, Diary author/completion/correction, and record time remain separate. Center timezone governs local operational date; stored instants are unambiguous. Historical facts survive commercial/guardian/booking changes.

Day-of operational reads also branch by persisted Session context. `sessions/day`, roster, and Arrival Desk must use a left/union projection that can include discovery Sessions without joining `path_programs`; discovery projection carries `sessionContextKind`, Center/time/space, and bounded Program/Syllabus display context from the shared catalog. Arrival Desk exposes `pathProgramId=null` for discovery. Learning-options, Learning Owner, Classroom Diary, and House learning-history evidence commands are not applicable to discovery and fail closed with a stable `PARTICIPATION_EVIDENCE_NOT_APPLICABLE`-class error rather than fabricating a Path or owner.

## Mutation safety, idempotency, and concurrency

Use shared finite batch boundaries. Booking/Registration confirmation includes final hard-capacity admission. House learning Attendance settlement atomically creates/resolves Participation, Attendance, unit/Pass settlement, Diary obligation, audit, and receipt. House first qualifying Registration PRESENT additionally resolves identity/Guardian/Membership and Visit linkage. Discovery first PRESENT instead atomically resolves identity/Guardian/Visit + `EXPLORE` Participation/Attendance with no Membership/Diary. Retries converge; different payload under the same key conflicts. Check-in never creates Attendance. ABSENT creates no fake Diary narrative.

Direct discovery Booking PRESENT uses the same finite atomic writer through its dedicated owner command. The generic `participation/settle` transport must branch on the server-loaded Session: House PRESENT keeps `session.evidence.submit` + Diary requirements; discovery accepts only `EXPLORE` + confirmed Booking and invokes the dedicated no-Diary command under `session.participation.manage` + `session.attendance.submit`. Caller omission of Diary can never turn a House Session into discovery behavior.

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
  capture_requirements: [Visit never implies Attendance, HOUSE_PATH PRESENT requires canonical Session Learning Owner and Syllabus-backed Diary obligation, OPEN_STUDIO_DISCOVERY PRESENT forbids Diary/Learning Owner and is attendance-only discovery evidence, offline-safe draft UX may not become canonical until server commit]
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

The Founder-approved Team Surface Doctrine now supplies UI authority for this split: Reception/center-wide operational Attendance and Visit actions inherit the `PINORIA` TOS family, while mentor-facing `LOP_HOC` remains pedagogy-only. `OPEN_STUDIO_DISCOVERY` uses that existing Reception/TOS participation surface with Center resource context only; it does not gain Toppi enrollment permissions or a Toppi conversion action. Canonical Session Learning Owner assignment/change is a BO management queue action for House learning Sessions and is never available for discovery Sessions. `LOP_HOC` may display House Attendance as a read-only fact and may own Journal/Evidence/Classroom Diary pedagogy; it must not expose learner Visit check-in/out or Attendance mutation controls. This presentation amendment does not move canonical Attendance, Visit, Diary, Learning Owner, permission, settlement, or audit authority out of Core.

## Errors and observability

Use `PARTICIPATION_INVALID_BASIS`, `PARTICIPATION_DUPLICATE`, `ATTENDANCE_DUPLICATE`, `VISIT_ALREADY_OPEN`, `LEARNING_OWNER_NOT_ASSIGNED`, `LEARNING_OWNER_CONFLICT`, and `LEARNING_OWNER_STALE_VERSION`, plus shared hard-capacity/commercial and existing validation/forbidden/stale/idempotency/dependency errors. Trace source-to-settlement without leaking child/contact/diary content.

## Required tests

Cover all existing House cases plus the bounded discovery branch: `OPEN_STUDIO_DISCOVERY` unresolved Registration appears in roster; first PRESENT creates/reuses Parent/Student/active Guardian + Visit + EXPLORE Participation + Attendance atomically; no HouseMembership/Diary/LearningOwner rows are created; result/replay returns null Membership/Diary; missing guardian/non-PRESENT/no-show/conflicting Student fails closed; confirmed existing-Student `EXPLORE` Booking settles PRESENT atomically with no Diary/Pass/Membership and wrong-basis/session/student fails; discovery PRESENT/ABSENT outcome correction needs no evidence permission/Diary and never changes identity; generic no-Diary PRESENT remains denied for House; `sessions/day`/Arrival Desk include discovery with null Path and correct Center resource; Learning Owner/evidence endpoints deny discovery; all `HOUSE_PATH` promotion/Diary/correction/day-of tests remain unchanged; Center-scoped TOS grant works while Path-only grant does not authorize discovery; fresh migration/integrity remains green.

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
