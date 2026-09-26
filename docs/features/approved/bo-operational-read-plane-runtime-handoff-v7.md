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

## Scope

- Keep F5 POST student-intakes creation behavior.
- Add private BO POST student-intakes/:studentProfileId/void.
- Reuse GLOBAL student.profile.manage for this bounded intake lifecycle only.
- Core Identity owns provenance, dependency guards, Student archive, exact Guardian end, conditional exact Parent/contact retirement, audit and replay.
- Team BO owns only the governed facade and School lifecycle presentation.
- Active learner directory returns ACTIVE Students only for Clean Verify.

## Mutation safety

Neutralization must be replay-safe and atomic. It may act only on IDs persisted by the original intake receipt. Reused Parent identity is never retired by this command. Intake-created Parent/contact is retired only when the exact created contact is still the sole contact and no surviving Guardian/auth challenge/auth session/PIN credential/PIN-change session/Piner handoff dependency exists. Active Subscription/DRAFT commercial state, open Visit/presence, or active governed Ward grant blocks neutralization.

## Access boundary

student.profile.manage remains BO-only and GLOBAL-only. Its semantics are now: create canonical BO Student Intake and neutralize that exact intake lifecycle. It does not grant generic Student/Parent/Guardian CRUD.

## Required evidence

- JCS01-TC01..TC04 predeploy/Production-GJ mappings.
- New Parent and reused Parent paths.
- Dependency/race fail-closed coverage.
- Archived Student absent from active learner directory.
- Exact Core + Team PR heads, type/lint/tests/build/CI.
- One canonical vmtct97 INDIE round; remediation is self-tested without re-review.

## Stop conditions

Stop on fuzzy Parent ownership, hard delete, direct Team D1, test-only Production endpoint, unguarded dependency destruction, generic identity CRUD expansion, or Production mutation from DEV.
