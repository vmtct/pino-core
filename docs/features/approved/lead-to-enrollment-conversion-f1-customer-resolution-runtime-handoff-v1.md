---
title: Lead to Enrollment Conversion F1 Customer Resolution Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: lead-to-enrollment-conversion
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: F1 implementation handoff subordinate to the approved Lead to Enrollment Conversion spec
parent_spec: docs/features/approved/lead-to-enrollment-conversion.md
---

# PLT-SALES F1 Customer Resolution Runtime Handoff v1

## Purpose
Authorize the first governed PLT-SALES runtime packet: canonical Lead/Intent to canonical Parent/Guardian/Student resolution, with no downstream commercial or delivery mutation.

## Scope
Authorize only F1 Core Customer Resolution. Resolve one canonical acquisition Lead/Intent to existing canonical Parent/Guardian/Student identity when possible, create only demonstrably missing canonical identity when safe, and persist bounded Sales conversion provenance. Do not implement F2-F9 runtime in this packet.

Required cases: existing Parent + existing Student; existing Parent + new Student; new Parent + new Student; sibling reuse of existing Parent; existing Student with missing Sales relation; source provenance originating from Open Studio. Ambiguous identity fails closed.

## Non-goals
No House Membership, Subscription, Service Unit, Enrollment, capacity, Session, Booking, Attendance, Open Studio auto-promotion, pricing, payment, generic CRM, deployment or remote database mutation.

## Dependencies and prerequisites
Requires PLT-LEAD `LOCAL_INTEGRATED`; PLT-COMMERCIAL, PLT-DELIVERY, PLT-OPEN-STUDIO, PLT-PARTICIPATION and PLT-ACCESS domain contracts. F1 must not write those downstream authorities.

## Module and ownership boundary
PLT-SALES is orchestration only. Start from canonical PLT-LEAD Lead/Intent. Reuse Identity domain normalization, Parent/Student/Guardian invariants and canonical IDs. Add one bounded orchestration relation such as `lead_customer_resolutions`; it may reference Lead/Intent, Parent, Student, resolution kind, actor and provenance but is never Person/Student/Guardian authority.

Parent exact-match uses canonical active contact identity before create. Student exact-match requires evidence strong enough to be unique; name/age similarity alone is insufficient. If evidence is ambiguous, return a stable ambiguity error instead of creating a duplicate.

## Persistence and migration
Use one additive migration for bounded Sales resolution provenance only. Prefer a unique logical key on the source Intent and foreign keys to canonical acquisition/identity rows. No migration may relax identity, commercial, Delivery, Participation or Open Studio constraints.

## Access and trust boundary
Private BO transport only. Reuse `acquisition.lead.manage` plus existing bounded identity permission where canonical doctrine requires it. No `sales.admin`, client-side authorization or caller-supplied identity authority.

## Lifecycle and time
F1 records identity-resolution provenance/time only. CLOSED or otherwise non-convertible Lead/Intent cannot silently resolve. F1 does not transition Lead to WON. Lead, identity, commercial, placement and Ops-readiness lifecycles remain separate.

## Mutation safety and concurrency
Same logical retry converges on one result; changed-payload idempotency reuse fails. Exact-match resolution precedes creation. Database constraints must prevent duplicate logical resolution and duplicate active contact identity. Command receipt, required identity/orchestration state and audit commit atomically. Concurrent conflicting attempts fail deterministically.

## Audit and provenance
Record actor, source Lead/Intent, exact canonical Parent/Student IDs, resolution kind, timestamp and request/correlation identity. Preserve Open Studio provenance already carried by the Lead. Audit payload must not repeat raw contact PII.

## Policy and configuration implications
F1 introduces no Policy Center stream. Fail-closed ambiguity and authority boundaries are invariants; the staff resolution choice is an operational decision; bindings/endpoints/environment identifiers remain deployment config.

## Errors and operational failure
Stable failures include Lead/Intent not found, non-convertible lifecycle, ambiguous identity, identity conflict, stale resolution, replay mismatch, invalid input, authorization denial and dependency unavailable. Never fabricate resolution success.

## Required behavior
1. Resolve exact Parent before create.
2. Resolve exact Student before create.
3. Reuse one Parent for siblings.
4. Create only demonstrably missing canonical identity.
5. Preserve source Lead/Intent and bounded provenance.
6. Fail closed on ambiguity.
7. Do not create House Membership or any downstream commercial/delivery/open-studio truth.

## Required tests
Cover existing Parent reuse; existing Student reuse; sibling reuse; existing Parent + new Student; create both; exact idempotent replay; changed-payload replay conflict; concurrent duplicate prevention; ambiguous identity fail-closed; closed Intent denial; unauthorized actor; no House Membership/Subscription/Enrollment/Open Studio writes; PII-minimized audit; fresh migration and module-boundary guards.

## Validation commands
Run targeted PLT-SALES/identity/acquisition tests, migration validation, `npm run verify:feature-contracts`, `npm run verify:module-boundaries`, `git diff --check`, then full `npm run verify` before builder handoff.

## Rollout and rollback safety
Additive local schema/runtime only. No staging/production migration or traffic cutover. Rollback before merge is branch removal; after merge, additive schema must remain backward-safe until a separately governed cleanup.

## Implementation stop conditions
Stop rather than widen scope if F1 requires pricing/offer rules, Subscription creation, Service Unit writes, Enrollment/capacity logic, Session mutation, automatic Open Studio promotion, payment, generic CRM, production secrets or remote database mutation.

## Independent audit
Fresh reviewer must verify exact candidate/main context, identity duplicate prevention, ambiguity fail-closed behavior, idempotency/concurrency, PII-minimized audit, Access boundaries and proof of no downstream authority writes.

## Handoff readiness
Engineering may implement, test, push and open a PR, then stop at `PRE-INDEPENDENT-AUDIT` / `DEV_HANDOFF_READY`. No merge, staging or production action is authorized.
