---
title: BO School Student Intake F5 Runtime Handoff v6
document_type: IMPLEMENTATION_HANDOFF
feature_id: bo-operational-read-plane
feature_code: PLT-BO
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to approved PLT-BO F0/F1/F2/F3/F4a and Founder-approved F5 Student Intake increment
parent_spec: docs/features/approved/bo-operational-read-plane.md
supplement: docs/features/approved/bo-operational-read-plane-school-student-intake-f5.md
---

# BO School Student Intake F5 Runtime Handoff v6

> Superseded for lifecycle neutralization by bo-operational-read-plane-runtime-handoff-v7.md. v6 remains the historical create-only F5 handoff.

## Purpose

Authorize only the BO adapter and canonical Identity command needed for Student Intake. Identity remains authoritative for Student, Parent contact, Guardian relationship, transaction, audit and replay semantics.

## Scope

- Core private BO transport allowlists `POST student-intakes`.
- Core Identity implements the command and registers GLOBAL `student.profile.manage`.
- Team BO School Students renders the intake form and forwards only the bounded payload to private Core.
- Existing Student reads remain governed independently.

## Non-goals

No House Membership, Subscription, Enrollment, Session, Attendance, Visit, reward, Pinoria, password/credential, role assignment, bulk import, heuristic Student dedupe, schema migration, staging mutation, or production mutation.

## Access and trust boundary

Core independently authorizes the BO surface and `student.profile.manage`; `student.profile.view` alone is insufficient. Client claims never prove permission, Parent identity, Student identity, or deduplication. Parent reuse is permitted only by an exact active normalized PHONE/EMAIL contact lookup.

## Module boundary

- PLT-BO owns BO composition, route allowlisting, and operator presentation.
- Core Identity owns Student, Parent/contact, Guardian write semantics, transaction, audit, and replay.
- Access Control owns permission registration and evaluation.
- Team owns no canonical identity persistence and must not infer or perform Student/Parent merges.

## Persistence and migration

No migration is authorized. F5 reuses canonical `student_profiles`, `parent_users`, `parent_contact_identifiers`, `guardian_relationships`, `audit_events`, and `command_receipts`. The write is one atomic D1 batch guarded against Parent/contact drift at commit time.

## Errors and operational failure

Missing BO or `student.profile.manage` authority returns a permission failure. Invalid contact or birth facts fail validation. Changed replay material conflicts. Parent/contact state drift detected at commit fails closed. No partial Student may remain after a failed atomic batch.

## Required tests

- Core: create Student/new Parent/contact/primary Guardian.
- Core: reuse only an ACTIVE Parent through exact normalized active PHONE/EMAIL contact.
- Core: exact replay returns stored result; changed replay conflicts.
- Core: contact retirement and Parent archive races fail with no partial Student.
- Core: permission registry reconciliation includes `student.profile.manage`.
- Team: bounded payload mapping, permission-aware form, no unrelated write controls.
- Exact-head lint, typecheck, build/verify and CI must pass.

## Validation commands

Core: focused Student Intake tests, ESLint/typecheck, `npm run features:index`, `npm run verify:feature-contracts`, then exact-head CI.

Team: focused intake UI/facade tests, lint/typecheck/build, then exact-head PR Validation.



## Lifecycle and time

F5 introduces no new stored lifecycle. Student and Parent rows use existing Identity statuses. The Guardian relationship starts at the canonical submitted UTC instant and remains half-open under existing Guardian rules. No Center-local scheduling or inferred timezone state is introduced.

## Errors and operational failure

Validation failures remain canonical 4xx errors. Missing BO/permission authority is 403. Replay mismatch, inactive contact ownership, and commit-time contact/status drift are conflicts. Unexpected persistence failures remain failures; the adapter must never synthesize success or alternate identity linkage.

## Validation commands

Run focused Student intake and access-registry tests, `npm run lint`, `npm run typecheck`, `npm run verify:feature-contracts`, migration portability checks, `git diff --check`, and repository-standard full CI on the exact candidate.

## Rollout and rollback safety

No schema/backfill is introduced. Source rollback removes the private adapter/service/permission metadata but does not delete identities already created by a successful governed command. Therefore staging must prove authorization, replay, and fail-closed race behavior before Production promotion. Production requires separate current Jira release Job + PAP-185/applicable Directive authority.

## Independent audit

One fresh exact-head independent review must verify approved F5/v6 authority against permission metadata, private BO transport, Identity service, atomic/replay semantics, focused tests, and current CI. PASS requires P0=0/P1=0 and no unresolved governance drift.

## Definition of Done

F5 spec and v6 handoff are governance-valid; exact Core and Team candidates pass required checks; fresh INDIE review has P0=0/P1=0; Core merges before Team consumption; staging later proves the BO intake journey without expanding F5 authority.

## Dependencies and prerequisites

Canonical Student/Parent/Guardian persistence and BO Access Control must remain available. Existing PLT-BO F2 Student presentation remains the parent surface. No commercial, delivery, participation, Pinoria, or credential contract may be silently required by intake.

## Lifecycle and time

F5 creates one ACTIVE Student, one ACTIVE Parent when no exact reusable Parent exists, one active contact for a new Parent, and one ACTIVE primary Guardian relationship effective at the supplied canonical instant. It does not create or advance House Membership or any commercial/delivery lifecycle.

## Mutation safety, idempotency, and concurrency

`identity.student_intake.create` uses canonical idempotency key hash plus request fingerprint. Exact replay returns the same result. Changed material input conflicts. If a reused Parent/contact changes between pre-read and commit, guarded statements abort the atomic write and leave no partial Student.

## Audit and provenance

The command records canonical audit evidence and a command receipt bound to the exact replay material and resulting canonical IDs. No BO shadow ledger is introduced. Provenance is the F5 spec, v6 handoff, exact Core/Team SHAs, CI, and fresh INDIE review.

## Policy and configuration implications

`POLICY`: NOT_APPLICABLE. Intake does not add configurable product policy. `DEPLOYMENT_CONFIG`: unchanged. The only new access capability is GLOBAL `student.profile.manage`, evaluated server-side through the existing BO authorization model.

## Rollout and rollback safety

There is no migration or backfill. Rollback is exact source rollback of the bounded Core/Team intake delta. Merge remains separate from staging or Production promotion.

## Implementation stop conditions

Stop if implementation requires heuristic Student merge, Parent reuse without exact active contact authority, client-supplied permission truth, direct Team persistence, Membership/Subscription/Enrollment/Attendance/Visit/reward/credential writes, non-atomic multi-database work, wildcard BO write authority, or a schema migration.

## Independent audit

A fresh reviewer must bind exact Core and Team heads and verify the F5/v6 authority, GLOBAL `student.profile.manage`, exact contact-only Parent reuse, Student non-merge invariant, atomic guarded batch, replay semantics, no unrelated domain writes, required validations, and no unresolved P0/P1.
