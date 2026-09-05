---
title: Workforce Timekeeping Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-timekeeping
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Workforce Timekeeping spec
parent_spec: docs/features/approved/workforce-timekeeping.md
---

# Workforce Timekeeping Runtime Handoff v1

## Purpose

Authorize only the bounded greenfield Core runtime described by the approved parent spec.

## Scope

Implement the bounded greenfield Core session model, migration `0014`, Center-time adapter, required self-service policy/authorization gates, check-in/check-out/current/history contracts, atomic audit, concurrency constraints, errors, tests, governance, and ADR described by the parent spec.

## Non-goals

No Notion/legacy import, Team OS wiring, public HTTP, admin correction/write, Scheduling, payroll/rounding, evidence persistence, or production action.

## Dependencies and prerequisites

Use locally integrated Center Identity, Workforce Identity, and Workforce Shift Operations plus current Access contracts. Center supplies IANA timezone through a typed application contract. Policy Center runtime is not required because the decision port is injected and must fail closed. No module may import another module's D1 adapter.

## Module and ownership boundary

Workforce owns TimekeepingSession and consumes Center time through an application contract. Access supplies principal/authorization contracts. No direct cross-module persistence adapter is imported.

## Persistence and migration

Migration `0014_workforce_timekeeping.sql` adds only the approved session table, indexes, constraints, and triggers. No import or external identifiers exist.

## Access and trust boundary

Derive target StaffMember from principal. Require active staff plus `staff.timekeeping.record_self` or `staff.timekeeping.view_self`; do not require `team.tos.access`. No BO or anonymous contract is added.

## Lifecycle and time

Add only `workforce_timekeeping_sessions`. `OPEN -> CLOSED` is the sole transition. A partial unique index protects one global OPEN per StaffMember; the service/transport boundary requires active assignment context and the insert guard validates assignment consistency; an immutable close-only trigger and mutation token protect exact-winner checkout; delete is forbidden.

UTC stores actual instants and canonical Center timezone resolves the immutable local work date at check-in. Check-out must be strictly later.

## Mutation safety, idempotency, and concurrency

D1 protects one OPEN, assignment context, close-only lifecycle, exact checkout winner, and immutability. State plus audit uses atomic batches. No retriable external transport means no v1 receipt.

## Audit and provenance

Check-in/out audit is atomic, attributed, and excludes policy/network evidence. Conditional checkout audit binds to the exact mutation token.

## Policy and configuration implications

Derive target StaffMember from principal. Require active staff plus `staff.timekeeping.record_self` or `staff.timekeeping.view_self`; do not require `team.tos.access`. Call the narrow CHECK_IN/CHECK_OUT policy port with Center-local context; absence, error, or denial fails closed. Commit success audit atomically and never persist policy/network evidence.

Eligibility is `POLICY`; lifecycle, identity, concurrency, time, and immutability are `INVARIANT`; check-in/out is an `OPERATIONAL_DECISION`; bindings are `DEPLOYMENT_CONFIG`. No rules DSL.

## Team Surface Decision

`NOT_APPLICABLE`: this handoff is Core-only and does not mutate or claim Team OS integration.

## Errors and observability

Use stable authorization, invalid-time, open conflict/missing, assignment mismatch, Center-time unavailable, and policy denied/unavailable errors. Do not expose database or sensitive evidence details.

## Required tests

Cover UUIDv7, UTC/local-date conversion, missing timezone, inactive/spoof denial, mandatory policy, required assignment success/missing/mismatch permutations and later cancellation, concurrency winners, time ordering, immutable history, split sessions, own reads, audit atomicity, scope exclusions, full migrations, portability, module boundaries, and `npm run verify`. Require an independent PRE-MAIN audit with no P0/P1.

## Validation commands

Run focused Vitest, `npm run verify`, fresh isolated `0001..0014` D1 migrations, and independent exact-diff PRE-MAIN audit.

## Rollout and rollback safety

Additive local code/schema only. No deploy or shared migration is authorized. Production rollout and rollback require a separate exact-candidate approval.

## Implementation stop conditions

Stop for unavailable atomic state+audit, inability to protect concurrency/assignment context in D1, correction/rounding/payroll semantics, public/admin writes, Team OS or Scheduling implementation, publication without required authority, or any production/shared mutation. Do not merge automatically.

## Definition of Done

Governance, schema, contracts, authorization, policy, audit, regression tests, fresh migrations, verification, and PRE-MAIN audit pass without P0/P1. Local completion is `LOCAL_INTEGRATED`, not production readiness.

## Independent audit

A fresh reviewer compares the approved spec/handoff to the exact code, migration, and tests before merge; CI does not substitute for this audit.
