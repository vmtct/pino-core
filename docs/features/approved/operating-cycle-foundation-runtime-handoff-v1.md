---
title: Operating Cycle Foundation Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: operating-cycle-foundation
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Operating Cycle Foundation
parent_spec: docs/features/approved/operating-cycle-foundation.md
---

# Operating Cycle Foundation Runtime Handoff v1

## Purpose

Authorize the bounded greenfield `Term` + `TermWeek` Core foundation approved by the Founder before `workforce-shift-operations`.

## Scope

Add governance evidence, ADR, migration, neutral `operating-cycle` domain/application/D1 adapter, internal create/read/list/date-resolution contracts, stable errors, and invariant tests.

## Non-goals

No ShiftTemplate, availability, assignment, timekeeping, scheduling, CoverageDemand, downstream domain logic, HTTP/Team UI, Notion import, or production mutation.

## Dependencies and prerequisites

`center-identity` must provide its locally integrated canonical active-Center contract. No Access runtime is needed because this slice exposes no transport.

## Module and ownership boundary

`src/modules/operating-cycle` neutrally owns Term/TermWeek. It may consume Center domain/application contracts but never Center persistence. Workforce and other domains later consume Operating Cycle contracts.

## Canonical model and contracts

Implement UUIDv7 `Term` and `TermWeek` exactly as the parent spec defines. Required contracts: create/get/list Terms by Center; create/list TermWeeks by ordinal; resolve one date inside explicit Term+Center context. No update/delete contract in v1.

## Persistence and migration

Migration `0012_operating_cycle_foundation.sql` adds only `terms`, `term_weeks`, query indexes, and containment/non-overlap insert/update triggers. Enforce positive ordinal and per-Term code/ordinal uniqueness without `ordinal <= 12`.

## Access and trust boundary

Internal/admin only; no transport means no permission addition. Stop before adding public, TOS, BO, or Founder routes.

## Lifecycle and time

No status vocabulary. Inclusive `YYYY-MM-DD` date ranges; Center timezone is future interpretation context. Creation/update timestamps are UTC instants; no v1 update/delete operation.

## Mutation safety, idempotency, and concurrency

Database constraints/triggers protect all cross-row invariants at insertion. Create duplicates fail with stable conflicts. No external retry contract or command receipt is introduced.

## Audit and provenance

Repository/migration provenance is sufficient for the unexposed internal foundation. Any actor-facing mutation transport requires a later atomic audit contract.

## Policy and configuration implications

Twelve-week cadence is `POLICY`, never DB hard-cap. Particular Term/TermWeek creation is `OPERATIONAL_DECISION`. Identity, containment, uniqueness, non-overlap, and contextual-only `rhythm_key` are `INVARIANT`. No rules DSL or Policy Center runtime.

## Team Surface Decision

`NOT_APPLICABLE`: no `pino-team-os` code, navigation, footer, or UI is in scope.

## Errors and observability

Map validation, missing, duplicate, containment, overlap, ambiguity, and database failures to stable Core codes. Never leak raw D1 errors as contract behavior.

## Required tests

Cover UUIDv7 IDs; ordinal validation; duplicate scope; cross-Term reuse; parent containment; overlap/adjacency; 13+ weeks; extensible contextual rhythm; deterministic none/ambiguous resolution; Center scope; no legacy coupling; module/governance verification; fresh migrations `0001..0012`; full `npm run verify`.

## Validation commands

Run `npm run verify`, a fresh isolated local D1 migration apply, and an independent exact-diff PRE-MAIN audit. Do not run remote migrations or deploy.

## Rollout and rollback safety

This is additive local code/schema only. Rollback before production is branch removal; production rollout is explicitly unauthorized.

## Implementation stop conditions

Stop if implementation requires a status lifecycle, update/delete semantics, protected transport, closed rhythm enum, overlap exception, legacy import, downstream behavior, or production mutation not approved in the parent spec.

## Definition of Done

Governance, schema, contracts, tests, fresh local migration, full verification, and independent PRE-MAIN review pass with no unresolved P0/P1 drift; branch/commit is reported without automatic merge or production action.

## Independent audit

A fresh reviewer must compare the approved spec against code, migration, tests, and exact head before merge.
