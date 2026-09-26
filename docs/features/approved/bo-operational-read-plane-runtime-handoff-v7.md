---
title: BO Student Intake Neutralization JCS-01 Runtime Handoff v7
document_type: IMPLEMENTATION_HANDOFF
feature_id: bo-operational-read-plane
feature_code: PLT-BO
spec_status: APPROVED
implementation_status: IMPLEMENTING
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: JCS-01 Journey Closure Train authority, successor to create-only F5/v6
parent_spec: docs/features/approved/bo-operational-read-plane.md
supplement: docs/features/approved/bo-operational-read-plane-student-intake-neutralization-jcs01.md
---

# BO Student Intake Neutralization JCS-01 Runtime Handoff v7

## Purpose

Close the normal Product lifecycle for a canonical BO-created Student Intake so test-created learner identity can be neutralized safely through the governed BO surface without direct D1 mutation, hard delete, fixture controllers, test-only Production endpoints, or fuzzy Parent ownership.

## Scope

- Keep F5 `POST student-intakes` creation behavior.
- Add private BO `POST student-intakes/:studentProfileId/void`.
- Archive only a Student proven to originate from the canonical `identity.student_intake.create` receipt.
- End that exact intake Guardian relationship.
- Conditionally archive only the exact intake-created Parent/contact when ownership and dependency guards prove safety; preserve reused/shared/dependent Parents.
- Return only ACTIVE Students from the active learner directory for Clean Verify.
- Team BO exposes the bounded lifecycle action and replay-safe retry UX.

## Non-goals

No generic Student, Parent, contact, or Guardian CRUD is authorized. No merge/dedupe, hard delete, arbitrary identity repair, direct Team D1 access, fixture cleanup endpoint, Production-only shortcut, Membership/Subscription/Enrollment creation, or Pinoria resource correction is introduced.

## Access and trust boundary

`student.profile.manage` remains BO-only and GLOBAL-only. Core independently evaluates permission and owns identity mutation semantics; Team owns presentation and private BO forwarding only. The permission now covers canonical Student Intake creation plus provenance-bound neutralization of that exact intake lifecycle and grants no broader identity authority.

## Module boundary

Core Identity owns intake receipt provenance, Student state, Guardian relationship state, Parent/contact ownership checks, dependency guards, atomic mutation, audit, and replay. Core learner delivery owns the ACTIVE-only directory filter. Core Access Control owns permission metadata. Team BO owns only the governed API facade, host/write allowlist, lifecycle modal, retry semantics, and Clean Verify refresh.

## Persistence and migration

No migration or new table is authorized. JCS-01 reuses `student_profiles`, `parent_users`, `parent_contact_identifiers`, `guardian_relationships`, `command_receipts`, `audit_events`, and existing dependency tables. New intake receipts persist the exact created contact identifier when the intake creates a Parent; reused Parent receipts store no created-contact identity. Neutralization is an atomic guarded write and preserves historical rows.

## Errors and operational failure

Missing BO or `student.profile.manage` authority fails with the canonical permission error. Invalid Student ID, expected version, reason, or replay material fails validation/conflict handling without mutation. Students not proven to originate from canonical BO Student Intake are ineligible. Active commercial, open Visit/presence, or active governed Ward dependencies fail closed and preserve the current lifecycle. If exact Parent/contact ownership or Parent dependency safety cannot be proven, Student/Guardian neutralization may complete but Parent/contact remains preserved. Atomic guard drift and persistence failures must not leave a partial lifecycle transition; ambiguous transport outcomes retry only the same idempotency key.

## Required tests

- JCS01-TC01: new Parent intake neutralizes Student + Guardian and safely retires the exact intake-created Parent/contact.
- JCS01-TC02: reused Parent remains valid and unchanged while Student + Guardian are neutralized.
- JCS01-TC03: unsafe Parent/contact retirement is refused/preserved under surviving ownership or dependency.
- JCS01-TC04: archived Student is absent from canonical active learner surfaces after Clean Verify.
- Core covers provenance, exact-contact ownership, replay, version/race guards, active commercial, presence, Ward, Parent auth/PIN/session/handoff dependencies, and ACTIVE-only directory behavior.
- Team covers bounded route allowlisting, idempotency requirement, normal School UI action, stable retry, and refresh behavior.
- Exact-head lint/type/tests/build and repository CI must pass.

## Validation commands

Core: focused JCS-01 Vitest suite, `npm run lint`, `npm run typecheck`, `npm run verify:feature-contracts`, `npm run verify:drift-protocol`, `git diff --check`, Wrangler deploy dry-run only, and exact-head CI. Team: focused School/facade/host tests, lint/typecheck/build, `git diff --check`, and exact-head PR Validation.

## Definition of Done

JCS01-TC01..TC04 are covered; exact Core and Team candidates are pushed and CI-green; one DEV self-audit is remediated; exactly one canonical vmtct97 independent review round has no unresolved P0/P1 after remediation; final exact-head self-test is green; Test Impact evidence is bound; and the machine handoff gate grants `DEV_HANDOFF_READY`. DEV does not merge main or deploy Production.

## Dependencies and prerequisites

Depends on the approved F5/v6 Student Intake creation authority, existing `student.profile.manage`, canonical command receipts, Guardian/Parent/contact lifecycle tables, BO private command forwarding, learner directory composition, and existing Subscription/Visit/Ward/auth/PIN/Piner-handoff dependency data. JCS-06 remains responsible for later Pinoria resource correction rather than expanding this slice.

## Lifecycle and time

Student moves from ACTIVE to ARCHIVED at the canonical command instant. The exact intake Guardian moves from ACTIVE to ENDED at the same canonical instant. A safely owned intake-created Parent may move to ARCHIVED and its exact created contact receives `retired_at`; reused/shared/dependent Parent identity remains materially unchanged. No scheduling timezone or inferred local-time state is introduced.

## Mutation safety, idempotency, and concurrency

Neutralization is replay-safe and atomic. It requires expected Student version, stable idempotency material, canonical receipt provenance, exact Guardian identity, and guarded current-state checks. Parent retirement requires a non-reused intake-created Parent, the exact created contact still active as the sole contact, no other active Guardian, and no surviving auth challenge/session, PIN credential/change session, or Piner handoff dependency. Active Subscription/DRAFT commercial state, open Visit/presence, or active governed Ward grant blocks neutralization. Guard drift fails closed.

## Audit and provenance

Core emits canonical audit evidence for governed identity lifecycle changes and persists replay receipts. Cleanup authority is traceable to the original Student Intake receipt IDs; no fuzzy contact or Parent inference is accepted. DEV evidence binds exact Core/Team PR heads, declared tests, CI, one self-audit, one independent reviewer round, remediation lineage, final self-test, and the JCS-01 Test Impact manifest.

## Policy and configuration implications

No new role, scope, environment secret, Production configuration, or generic identity permission is introduced. The existing `student.profile.manage` description is widened only to document this bounded create-plus-neutralize Student Intake lifecycle, and the feature registry points to this v7 handoff. Protected feature-governance/auth contract epochs must advance with those governed contract changes.

## Rollout and rollback safety

No schema/backfill exists. Source rollback can remove the new BO void path and UI without deleting identities or history already changed by a successful governed command. RC independently decides merge and Production release. DEV validation may use local/dry-run build evidence only and must not mutate Production.

## Implementation stop conditions

Stop on fuzzy Parent/contact ownership, hard delete, direct Team D1, test-only Production endpoint, unguarded dependency destruction, generic identity CRUD expansion, replay without a stable idempotency key, inability to prove exact intake provenance, or any Production mutation from DEV.

## Independent audit

Run exactly one canonical vmtct97 independent review round on the exact pushed candidate after DEV self-audit remediation and CI green. The review must assess provenance, Parent/contact ownership, dependency/race fail-closed behavior, replay, permission scope, active learner filtering, Team boundary, and negative cases. Remediate all findings and self-test the final head without a second independent round.
