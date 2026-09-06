---
title: Workforce Timekeeping Operations F5 Safe Anomalies Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-timekeeping-operations
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved WFM-TIME-BO F5 anomaly instruction reconciled on 2026-09-06
parent_spec: docs/features/approved/workforce-timekeeping-operations.md
---

# Workforce Timekeeping Operations F5 Safe Anomalies Runtime Handoff v1

## Purpose
Expose only operational anomaly flags that are directly and safely derivable from canonical WFM-TIME state, without turning heuristics into attendance/payroll policy.

## Scope
Add `CORRECTED` to the bounded manager read projection when a current latest append-only `TimekeepingCorrection` exists. Preserve existing `MISSING_ASSIGNMENT` and `ASSIGNMENT_UNAVAILABLE`.
## Non-goals
No OPEN duration threshold, inferred missing-checkout policy, assignment-window compliance, exception-assignment classification, payroll/overtime meaning, mutation, migration, merge or deployment.
## Dependencies and prerequisites
Depends on WFM-TIME-BO F0/F2/F4 and canonical WFM-TIME correction lineage. No Team API change is required because anomaly flags are already rendered generically.
## Module and ownership boundary
`timekeeping-manager-read-service` remains a read projection. F5 does not create policy or mutate attendance. WFM-TIME remains sole attendance authority and WFM-DUTY remains separate.
## Persistence and migration
No migration and no writes. `CORRECTED` is derived from the already-joined latest correction row.
## Access and trust boundary
Same F0 BO surface and `staff.timekeeping.view` Center authorization. No new permission.
## Lifecycle and time
`CORRECTED` is lifecycle provenance only: present iff a current correction lineage head exists for the session. No time threshold is introduced.
## Mutation safety, idempotency, and concurrency
Read-only packet; no command/idempotency surface. Concurrent correction changes are reflected on the next canonical read.
## Audit and provenance
No new audit event. The flag points to provenance already exposed through `latestCorrection`; raw audit remains in Core.
## Policy and configuration implications
No POLICY/configuration. Explicitly omit `OPEN_TOO_LONG` and `MISSING_CHECKOUT` until a canonical threshold exists; omit `OUTSIDE_ASSIGNMENT_WINDOW` because current template metadata is not guaranteed historical snapshot; omit `EXCEPTION_ASSIGNMENT` until canonical exception provenance exists.
## Team Surface Decision
Existing BO Timekeeping UI already renders anomaly flags; no Team mutation or new UI authority is required for F5.
## Errors and operational failure
No new error class. Incomplete correction projection continues to fail closed under existing canonical projection guards.
## Required tests
Prove corrected sessions include `CORRECTED`; uncorrected sessions remain unchanged; F0/F2/F4/WFM-TIME/WFM-DUTY regressions remain green.
## Validation commands
Run focused Vitest for BO read/correction/missed-checkout/WFM-TIME/WFM-DUTY, `npm run features:index`, `npm run verify:feature-contracts`, and `git diff --check`.
## Rollout and rollback safety
Read-only additive projection flag, no migration/shared-state action. Rollback removes only derived UI signal.
## Implementation stop conditions
Stop if any requested anomaly requires an invented threshold, payroll rule, non-historical assignment comparison, or mutation.
## Definition of Done
Safe anomaly projection implemented, tested, pushed and represented by a stacked PR; unsafe heuristic anomalies remain explicitly omitted. Engineering stops before independent audit.
## Independent audit
A later independent reviewer verifies exact PR heads/bases, WFM-DUTY separation, concurrency/idempotency, audit provenance and no hidden mutation. This Engineering session must not perform that audit, merge, stage or deploy.
