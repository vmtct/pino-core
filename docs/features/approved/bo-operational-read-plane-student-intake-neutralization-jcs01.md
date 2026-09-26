---
title: BO Student Intake Neutralization JCS-01
document_type: FEATURE_INCREMENT
feature_id: bo-operational-read-plane
feature_code: PLT-BO
spec_status: APPROVED
implementation_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-authorized Journey Closure Train journey-closure-train-2026-09-26-001 / JCS-01
parent_spec: docs/features/approved/bo-operational-read-plane.md
predecessor_increment: docs/features/approved/bo-operational-read-plane-school-student-intake-f5.md
---

# BO Student Intake Neutralization JCS-01

## Goal

Close the normal Product lifecycle of a BO-created Student Intake so Golden Journey data can be neutralized without direct D1 mutation, hard delete, fixture controllers, test-only Production endpoints, or fuzzy Parent ownership.

## Authorized lifecycle

GLOBAL student.profile.manage authorizes only these BO Student Intake mutations in this increment:

1. POST student-intakes — existing F5 creation authority.
2. POST student-intakes/:studentProfileId/void — provenance-bound neutralization:
   - require the Student to originate from the canonical identity.student_intake.create receipt;
   - archive that Student while preserving history and audit;
   - end the exact Guardian relationship created by that intake;
   - if and only if the intake created a Parent and exact contact and that Parent has no surviving Guardian/authentication/PIN/session/handoff dependency and no additional contact identity, archive the Parent and retire only that exact created contact;
   - reused/shared/dependent Parents remain ACTIVE and materially unchanged;
   - active commercial, open Visit/presence, and active governed Ward ownership dependencies fail closed.

This does not authorize arbitrary Student edits, arbitrary Parent/contact mutation, arbitrary Guardian ending, merge/dedupe, or hard delete.

## Product/UI contract

The BO School Student detail exposes a discoverable Lưu trữ intake lifecycle action. The command requires a reason and stable idempotency key. Ambiguous transport outcomes retry the exact same command. After success, every dismissal path refreshes the canonical active learner directory; archived learners no longer appear as active School/Ward/Presence candidates.

## Trust and safety

Core remains the identity authority and independently checks student.profile.manage. Team owns no identity persistence. The service binds cleanup to canonical intake receipt IDs and uses atomic guarded writes. Cleanup fails closed if ownership or dependencies cannot be proven safe. Historical attendance, audit, Ward history, and other immutable records are preserved.

## Test impact

JCS01-TC01 new Parent; JCS01-TC02 reused Parent; JCS01-TC03 dependency guard; JCS01-TC04 Production UI Clean Verify. Adjacent impact includes learner fixtures used by GJ-PNR-PRESENCE-01, GJ-PNR-WARD-01, and Attendance/learner journeys.

## Release boundary

This increment authorizes DEV implementation only. Merge and Production deploy remain separate RC decisions. No Production mutation is authorized by this document.
