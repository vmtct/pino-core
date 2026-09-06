---
title: Workforce Timekeeping Operations F6 Composed Acceptance Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-timekeeping-operations
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved WFM-TIME-BO F6 composed acceptance instruction reconciled on 2026-09-06
parent_spec: docs/features/approved/workforce-timekeeping-operations.md
---

# Workforce Timekeeping Operations F6 Composed Acceptance Runtime Handoff v1

## Purpose
Prove the full WFM-TIME-BO family composes through canonical assignment, WFM-TIME attendance, BO reads, append-only correction, missed-checkout resolution, safe anomalies and audit provenance without introducing another authority.
## Scope
Acceptance-only packet. Add a composed Core test and durable handoff evidence; no production runtime behavior is added in F6.
## Non-goals
No new API, schema, policy, UI, migration, payroll semantics, merge, staging or deployment.
## Dependencies and prerequisites
Depends on Core F0/F2/F4/F5 and Team F1/F3/F4 candidates. WFM-DUTY remains separate.
## Module and ownership boundary
Tests real WFM-TIME self service plus BO transport. Assignment remains WFM-PLAN input; attendance truth remains `TimekeepingSession`; corrections remain append-only F2; F4 closes exact OPEN only.
## Persistence and migration
No migration. Acceptance proves F2 migration 0082-backed corrections do not rewrite raw CLOSED rows.
## Access and trust boundary
Manager read/correct operations traverse canonical BO Access with Center-scoped permissions; staff check-in/out uses canonical self service.
## Lifecycle and time
Composed happy path proves OPEN then CLOSED, exact duration, then corrected effective view while recorded timestamps remain unchanged.
## Mutation safety, idempotency, and concurrency
F6 adds no mutation. Edge coverage is inherited and rerun from F0/F2/F4 suites for one-OPEN, stale/concurrent correction, idempotency conflict, exact missed-checkout close and invalid ordering.
## Audit and provenance
Acceptance asserts `WORKFORCE_TIMEKEEPING_CHECKED_IN`, `WORKFORCE_TIMEKEEPING_CHECKED_OUT`, and `WORKFORCE_TIMEKEEPING_CORRECTION_CREATED` are preserved across the composed path.
## Policy and configuration implications
No new policy/configuration. F5 unsafe heuristic anomalies remain explicitly omitted.
## Team Surface Decision
No new Team code in F6. Existing F1/F3/F4 browser evidence covers list/detail, correction refetch and OPEN→CLOSED missed-checkout UI.
## Errors and operational failure
No new errors. Existing focused suites rerun wrong Center, invalid ordering, stale/concurrent correction, idempotency changed payload, legacy nullable assignment, split sessions and missed checkout.
## Required tests
Run composed F6 plus all focused F0/F2/F4/WFM-TIME/WFM-DUTY regressions. Acceptance must prove raw CLOSED history remains unchanged after correction and effective projection changes only through correction lineage.
## Validation commands
Run six focused Vitest files including `workforce-timekeeping-bo-composed-e2e.test.ts`, `npm run features:index`, `npm run verify:feature-contracts`, and `git diff --check`. Team evidence remains PR #318/#319/#320 gates and browser proofs.
## Rollout and rollback safety
Evidence/test-only packet. No shared-state execution.
## Implementation stop conditions
Stop if acceptance requires bypassing BO Access, mutating CLOSED raw history, collapsing Duty exception authority into Timekeeping, or inventing policy.
## Definition of Done
Composed acceptance plus edge regressions green, governance documented, branch pushed and PR open. Engineering stops at PRE-INDEPENDENT-AUDIT.
## Independent audit
A later independent reviewer verifies exact PR heads/bases, WFM-DUTY separation, concurrency/idempotency, audit provenance and no hidden mutation. This Engineering session must not perform that audit, merge, stage or deploy.
