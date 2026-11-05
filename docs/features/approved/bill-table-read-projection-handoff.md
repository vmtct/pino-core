---
title: Bills Table Read Projection Handoff
document_type: IMPLEMENTATION_HANDOFF
feature_id: bill-table-read-projection
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: PAP-1527 / PAP-1362 scoped Founder implementation instruction 2026-11-05
---

# Bills Table Read Projection Handoff

## Purpose

Implement only [the registered read contract](bill-table-read-projection.md),
under PAP-1527. Reuse existing BO/HO authentication and authorization. Query only
billing-owned Center-bound Draft origins and canonical financial ledger. Redact
all names until independent Center row visibility is provable; return unavailable
code rather than invent numbering. Keep legacy Center ambiguity explicit.

Add unit/SQLite contract and authorization regression coverage for empty/multiple
lines and students, discounts, issued payment/refund/void semantics, original
creation, freshness, pagination, Center denial and inconsistent snapshots. Run
focused checks/typecheck and report actual results. No schema, writer, permission,
grant, public route, commit, push, PR, merge or deployment change.

## Scope
Additive BO/HO Center read projection, only Center-bound Draft origins.

## Non-goals
No new identity disclosure, numbering, legacy Center inference or finance write.

## Dependencies and prerequisites
Existing PLT-BILLING ledger, Bill Draft/Issue schema 0166/0167 and Access kernel.

## Module and ownership boundary
Billing queries its own tables. Identity owns names and row visibility; this
slice reads no identity table and returns redacted display states.

## Persistence and migration
No persisted state or migration. Read indexed page IDs and aggregate their items
and payments within one statement. Student ID output capped at 100 per Bill.

## Access and trust boundary
Native BO entry plus billing.view at explicit Center. Native HO active GLOBAL
Founder plus billing.view at explicit Center. No public registration or grants.

## Lifecycle and time
Original Draft creation survives Issue; payment time uses confirmed nonvoided
PAYMENT occurred_at. Refunds do not become payment dates.

## Mutation safety and concurrency
Read-only statement snapshot. Each cursor page is a new live snapshot.

## Audit and provenance
Canonical versions and ledger count/version sum; existing write audits unchanged.

## Policy and configuration implications
Existing ledger/Center/PII invariants only, no editable policy/configuration.

## Errors and operational failure
400 invalid pagination, authorization denial, 409 inconsistent issued ledger,
unavailable Draft totals/code, redacted names. No fallback or synthetic success.

## Required tests
SQLite aggregation, distinct students, discount and payment/refund/void math,
timestamp preservation, pagination, bounded output, BO and HO negative ACL.

## Validation commands
Run focused tests, npm.cmd run typecheck, npm.cmd run verify and git diff --check.
Report environment/tool blockers separately from application failures.

## Rollout and rollback safety
This session stops at local reviewable files. Rollback removes additive routes
and service without changing data. Deployment needs its own authorization.

## Implementation stop conditions
Stop the affected scope if Center, identity or ledger truth would require
new schema/permissions or unsafe queries; report exact evidence.

## Definition of Done
Local contract implemented and checks honestly reported; limited legacy/code/name
coverage explicit. No claim of Staging/FE parity or all-Epic completion.

## Independent audit
No independent agent/review requested. Current PAP-184 review freeze applies;
normal executable security and repository checks remain required.
