---
title: Workforce Timekeeping Operations F4 Missed Checkout Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-timekeeping-operations
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved WFM-TIME-BO F4 missed-checkout instruction reconciled on 2026-09-06
parent_spec: docs/features/approved/workforce-timekeeping-operations.md
---

# Workforce Timekeeping Operations F4 Missed Checkout Runtime Handoff v1

## Purpose
Implement a bounded BO manager command that resolves one exact forgotten checkout without weakening WFM-TIME raw-session authority or absorbing WFM-DUTY exception ownership.

## Scope
For an exact canonical OPEN `TimekeepingSession`, accept an explicit canonical UTC `checkOutAt`, mandatory reason and `Idempotency-Key`. Authorize the authenticated BO manager for the session Center using `staff.timekeeping.correct`. Close that exact row through the existing OPEN→CLOSED state transition, return the resulting canonical session plus bounded resolution provenance, and require a Core refetch for consuming UI.

## Non-goals
No auto-close timer, bulk close, inferred checkout time, correction row for OPEN attendance, assignment mutation, Duty exception approval/resolution, policy bypass for ordinary self-checkout, payroll/overtime semantics, approval workflow, merge, deployment or shared-state mutation.

## Dependencies and prerequisites
Depends on WFM-TIME-BO F0/F2 plus canonical WFM-TIME and the now-merged WFM-DUTY F4 manager exception contract. Incoming WFM-DUTY changes are reconciled before implementation; Duty and Timekeeping BO dispatch remain distinct. F4 uses no new migration beyond F2 migration 0082.

## Module and ownership boundary
WFM-TIME remains the sole raw `TimekeepingSession` authority and owns the OPEN→CLOSED transition. F4 adds a manager orchestration service inside Workforce; it does not write Duty exception state or create a second attendance store. WFM-DUTY remains sole owner of checkout-obligation exception request/approval semantics.

## Persistence and migration
No migration. Reuse `workforce_timekeeping_sessions.close_mutation_id`, the immutable-after-close trigger, `command_receipts` and `audit_events`. The manager command updates only `status`, `check_out_at`, `close_mutation_id`, and `updated_at` on an exact OPEN row. Existing F2 correction rows are untouched.

## Access and trust boundary
Require BO surface access plus `staff.timekeeping.correct` at the target session Center. The manager need not be the StaffMember. Never trust caller role names, Center claims or UI visibility. Session Center and target Staff are read from canonical Core state before authorization.

## Lifecycle and time
Only OPEN sessions are eligible. `checkOutAt` must be a canonical UTC instant strictly after recorded `checkInAt`; it is explicit manager-supplied operational evidence and may represent a backdated missed checkout. The stored `workDate` and check-in remain unchanged. Once CLOSED, normal WFM-TIME immutability applies and later timestamp changes require F2 append-only correction.

## Mutation safety, idempotency, and concurrency
Use CAS `WHERE id=? AND status='OPEN' AND check_out_at IS NULL AND close_mutation_id IS NULL`. Generate a unique close mutation id. Same idempotency key + same payload replays the stored result; same key + changed payload conflicts. Conditional audit and receipt are committed atomically with the successful close. Competing manager/self checkout attempts permit one winner only.

## Audit and provenance
Emit `WORKFORCE_TIMEKEEPING_MISSED_CHECKOUT_RESOLVED` with manager actor, target Staff/Center/assignment/workDate, recorded check-in, explicit checkout, mandatory reason and resolution type. Do not approve, reject or rewrite any WFM-DUTY exception. Do not create an F2 correction row for this OPEN→CLOSED transition.

## Policy and configuration implications
No POLICY or deployment configuration. Exact-session closure, mandatory reason, explicit timestamp, scoped authorization, idempotency and CAS are INVARIANTS. Manager resolution is an OPERATIONAL_DECISION. Ordinary staff checkout policy remains unchanged.

## Team Surface Decision
BO / Workforce / Timekeeping detail panel. F4 consuming UI may expose `Resolve missing checkout` only for OPEN rows, showing recorded check-in and requiring explicit checkout + reason. It must submit to Core and refetch; no optimistic closure.

## Errors and operational failure
Invalid instant/reason/order returns controlled validation error. Missing session returns canonical timekeeping not-found. Already-closed or concurrent close returns controlled conflict. Foreign Center remains canonical Access denial. Internal D1 errors must not become success or leak SQL.

## Required tests
Prove exact OPEN close, raw check-in/workDate preservation, no correction-row creation, Duty exception state untouched, reason/audit provenance, same-command replay, changed-payload conflict, invalid timestamp/order/reason, foreign Center denial, one-winner concurrency, one audit, and F0/F2/WFM-TIME/WFM-DUTY regressions.

## Validation commands
Run `npx vitest run test/workforce-timekeeping-missed-checkout.test.ts test/workforce-timekeeping-correction.test.ts test/workforce-timekeeping-bo-read.test.ts test/workforce-timekeeping.test.ts test/workforce-staff-duty-f4-manager.test.ts`, `npm run features:index`, `npm run verify:feature-contracts`, and `git diff --check`. Report baseline repository-wide typecheck failures separately. Do not run independent audit.

## Rollout and rollback safety
Additive runtime only, no migration or shared-state execution. Existing CLOSED history is never reopened. Release sequencing belongs to Merge Tower/Production Train; Engineering does not merge or deploy.

## Implementation stop conditions
Stop if resolving missed checkout requires mutating Duty exception state, inventing checkout time, reopening CLOSED attendance, bypassing Access, weakening immutable-session triggers, or introducing payroll/approval policy. Reconcile fresh canonical-main contract drift before further material edits.

## Definition of Done
Core command, permission semantics, CAS/idempotency/audit behavior, focused tests and consuming Team F4 UI are implemented, pushed and represented by PRs with exact dependency evidence. Engineering stops at PRE-INDEPENDENT-AUDIT.

## Independent audit
A later independent reviewer verifies exact PR heads/bases, WFM-DUTY separation, concurrency/idempotency, audit provenance and no hidden mutation. This Engineering session must not perform that audit, merge, stage or deploy.
