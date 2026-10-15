---
title: BO School Student Intake F5
feature_id: bo-operational-read-plane
feature_code: PLT-BO
document_type: FEATURE_INCREMENT
spec_status: APPROVED
implementation_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved BO Student + Parent intake slice on 2026-09-22
parent_spec: docs/features/approved/bo-operational-read-plane.md
surfaces: pino-core,pino-team-os
---

# BO School Student Intake F5

## Intent

Add one bounded BO command that creates a canonical Student identity together with one primary Guardian relationship and a canonical Parent contact. F5 is an identity intake adapter inside the existing School / Students manager surface; PLT-BO does not become owner of Student, Parent, Guardian, Registration, Membership, or commercial semantics.

## Canonical command

Private BO command: `POST student-intakes`.

Input is limited to Student display name, DOB tuple + precision, optional Guardian display name, canonical contact type/value, Guardian relationship type, effective instant, and replay evidence.

Success returns only canonical `studentProfileId`, `parentUserId`, `guardianRelationshipId`, and whether the Parent was reused.

F5 does not create House Membership, Subscription, Enrollment, Registration, Booking, Visit, Attendance, credentials, or Pinoria state.

## Identity and Parent reuse

Identity remains owned by the canonical Identity module.

- Every successful command creates exactly one new Student.
- Contact normalization follows canonical Parent contact rules.
- An ACTIVE Parent with the same active normalized contact may be reused.
- An inactive Parent owning that contact fails closed.
- Parent reuse is based only on the canonical active contact, never display-name similarity.
- Reused Parent facts are not silently rewritten by intake.
- A new Parent receives one primary active contact and the submitted display name.
- The new Guardian relationship is ACTIVE and primary for the new Student from the submitted effective instant.

F5 does not merge two Students, merge Parents, reactivate archived identities, or perform fuzzy matching.

## Access and trust boundary

A new canonical permission `student.profile.manage` is approved with:

- domain: `student`
- action: mutation
- surface applicability: BO only
- allowed scope: GLOBAL only
- meaning: create canonical Student identity with Parent contact and Guardian relationship from the private BO intake surface

BO shell access remains independently required. The server authorizes `student.profile.manage` before parsing or executing the command. Navigation visibility, Team UI state, typed IDs, email/phone ownership, or existing `student.profile.view` do not imply mutation authority.

No role receives this permission implicitly merely because the key exists. Role grants remain separately governed Access state.

## Persistence and transaction boundary

F5 reuses the existing canonical tables `student_profiles`, `parent_users`, `parent_contact_identifiers`, `guardian_relationships`, `audit_events`, and `command_receipts`. No new schema migration is authorized.

The Student row, any newly-created Parent/contact, primary Guardian relationship, required audit records, and replay receipt commit in one D1 atomic batch. If a reused Parent loses the matching active contact or becomes unavailable before commit, the command fails closed and must not leave a Student orphan.

Canonical unique/contact and Guardian overlap constraints remain authoritative.

## Replay and concurrency

The command scope is `identity.student_intake.create`.

`idempotencyKeyHash` plus `requestFingerprint` are mandatory replay evidence. The same key/fingerprint returns the stored result; the same key with changed material input returns conflict. A race that succeeds elsewhere may be recovered only through the matching durable receipt.

Concurrent contact ownership drift, archived Parent state, primary-Guardian conflict, or other canonical persistence conflicts fail closed. F5 must not manufacture alternate identity linkage after such a conflict.

## Audit and privacy

Successful creation emits the existing canonical Identity audit families for Student, newly-created Parent/contact when applicable, and Guardian relationship. Reusing an existing Parent does not fabricate a Parent-created event.

Logs and user-facing errors must not expose raw password, token, replay hash, or unnecessary child/guardian contact detail.

## Team Surface Decision

```yaml
surface: BO
primary_device: DESKTOP

tos:
  app_family: NONE
  entry_context: none
  footer_items: []
  theme: none
  primary_action: none
  capture_requirements: none

bo:
  sidebar_group: School
  subnavigation: Students
  primary_layout: SPLIT_VIEW

shared:
  permission_context: team.bo.access + student.profile.manage GLOBAL
  cross_domain_links: Student, Parent, Guardian

founder_layout_review: APPROVED
```

F5 adds intake inside the already-approved Students workspace. It does not create a new global navigation model.

## Non-goals

No Student edit/delete, Parent edit/delete, Guardian replacement/end, deduplication console, CSV import, Enrollment/Subscription creation, House Membership creation, credential establishment, fuzzy identity merge, contact verification claim, new public endpoint, direct Team D1 access, or Production mutation is authorized by F5.

## Errors and observability

Invalid DOB/contact/relationship input returns canonical validation failure. Permission denial is 403. Existing inactive contact ownership, replay mismatch, or commit-time identity drift returns a canonical conflict. Unexpected persistence failure remains infrastructure failure and may not be converted into apparent success.

## Required tests

- successful new Student + new Parent/contact + primary Guardian + receipt;
- normalized contact reuse of an ACTIVE Parent while creating a distinct Student and Guardian;
- same replay returns exactly the stored canonical IDs;
- changed material input under the same replay key conflicts;
- reused Parent contact retirement race leaves no Student;
- reused Parent status race leaves no Student;
- permission metadata is BO-only and GLOBAL-only;
- missing `student.profile.manage` denies before mutation;
- full feature-contract, type, migration-portability and repository CI remain green.

## Release risk

Class C release safety profile because F5 adds a durable identity mutation and a new authorization permission. Production promotion requires current exact-head CI, clean independent review, full staging evidence proving authorized success + unauthorized denial + replay, and normal rollback/preflight controls. Merge alone is not Production authorization.

## Stop conditions

Stop if implementation requires new identity tables, fuzzy matching, Parent/Student merge, non-GLOBAL mutation scope, automatic permission grant, public intake, non-atomic writes, cross-database mutation, or any House Membership/commercial side effect.

## Acceptance

F5 is complete when approved authority and runtime handoff are registry-bound, Core exact-head CI is green, independent review has no unresolved P0/P1, Team consumes only the private command, and staging proves the bounded BO journey without widening authority.

## JCS-01 lifecycle amendment — 2026-09-26

The original F5 non-goal against Student/Parent edits and Guardian ending remains true for arbitrary identity administration. It is superseded only for the exact, provenance-bound Student Intake neutralization authorized by bo-operational-read-plane-student-intake-neutralization-jcs01.md: archive the Student created by identity.student_intake.create, end that exact intake Guardian, and retire only the exact intake-created Parent/contact when no surviving relationship or dependency exists. Reused/shared/dependent Parents are preserved. This is not generic edit/delete authority.
