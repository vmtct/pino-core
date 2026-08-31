---
title: Policy Center Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: policy-center
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Technical handoff subordinate to the approved Policy Center feature contract and ADR 0016
parent_spec: docs/features/approved/policy-center.md
---

# Policy Center Runtime Handoff v1

## Purpose

Preserve the technically reviewed Policy Center runtime contract in one canonical implementation package and record the bounded Core-only Workforce seed now authorized for implementation.

The approved Policy Center product contract and ADR 0016 are authoritative. This handoff introduces no new Founder/business semantics.

## Scope

Implement the smallest Policy Center runtime needed for versioned, effective-dated, domain-owned business policy governance and the narrow Availability/Timekeeping Workforce adapters. BO UI and Team OS integration remain outside this handoff slice.

## Non-goals

- no generic rules engine;
- no workflow/approval engine;
- no universal target inheritance hierarchy;
- no Manager assignment UI inside Policy Center;
- no deployment/secrets management;
- no retroactive rewrite of effective policy history;
- no production deployment authorization.

## Dependencies and prerequisites

The original prerequisites were:

1. `tos-access-control` runtime can protect Policy Center reads/writes with canonical authorization; and
2. `center-identity` runtime provides canonical Center IDs/timezone for Center policy targets.

Center Identity is locally integrated. Access Control remains globally `PARTIAL`, but its canonical application contract, `team.bo.access`, and `workforce.policy.manage @ GLOBAL` enforcement are locally available for the private mutation boundary. That is sufficient for this Core-only slice; it is not evidence that Access Control's independent DoD or Team OS integration is complete.

The prior `PA_EVENING_SHIFT` candidate is not implemented here because it is unrelated to the two existing mandatory runtime gates and its scheduling semantics remain outside this bounded seed.

## Module and ownership boundary

Policy Center is a Founder control-plane/governance capability in pino-core. It owns policy stream/version persistence, lifecycle commands, catalog/query projections, effective-time resolution infrastructure, and orchestration to domain policy definitions.

Owning domains retain policy payload meaning, validation, composition, effective behavior, and Impact Preview logic. Policy Center must not inspect arbitrary domain tables or interpret arbitrary JSON as business semantics.

## Canonical model and contracts

Logical stream identity:

```text
PolicyStream
- id
- domain
- policyKey
- targetType
- targetId nullable where allowed
- revision
```

Version identity:

```text
PolicyVersion
- id
- streamId
- version
- storedState: DRAFT | PUBLISHED
- effectiveFrom
- effectiveUntil nullable/derived
- payload
- createdByUserId
- createdAt
- changeReason
- supersedesVersionId nullable
```

Founder-facing `Current`, `Upcoming`, and `History` are derived from effective intervals/time, not from a scheduler mutating stored rows from SCHEDULED -> ACTIVE -> SUPERSEDED.

V1 publication appends a chronological effective timeline. Effective historical versions are immutable.

## Persistence and migration

Use D1 relational persistence with canonical opaque IDs and repository conventions. The design must support:

- one logical stream per domain/policyKey/target;
- immutable published versions;
- at most one mutable Draft per stream;
- chronological non-ambiguous effective timeline;
- optimistic stream revision for stale-write protection;
- indexes for catalog/current/upcoming/history queries;
- normalized null-target uniqueness where SQLite null uniqueness would otherwise permit duplicate logical streams.

Do not add a scheduler merely to flip status labels.

## Access and trust boundary

Policy Center is protected Founder/control-plane behavior. Workforce v1 policy reads/writes use the already-approved `workforce.policy.manage @ GLOBAL`; do not invent `workforce.policy.view` merely for this implementation.

Every protected query/mutation must use canonical Access Control server-side. UI visibility is not authorization.

## Lifecycle and time

Conceptual product lifecycle remains:

```text
Draft -> future/published -> effective history
```

Stored runtime state is intentionally smaller: `DRAFT | PUBLISHED`. `Current`, `Upcoming`, and `Historical/Superseded` are computed from effective-time intervals.

Record time and effective time are distinct. Center-targeted local clock payloads such as an evening shift resolve through the target `Center.timeZone`; policy infrastructure itself stores canonical instants/effective dates according to the owning policy definition.

## Mutation safety, idempotency, and concurrency

D1 `batch()` is the finite atomic write boundary per ADR 0003. Do not emulate an interactive transaction callback.

Concurrency-sensitive guards belong in SQL constraints/conditional statements/revision predicates inside the atomic batch, including:

- one Draft per stream;
- expected stream revision;
- valid chronological publish insertion;
- state + audit atomicity;
- idempotent command replay where the transport may retry.

Do not use application pre-read/check/write as the final correctness boundary.

## Audit and provenance

Stable lifecycle events should cover version creation, scheduling/publication, activation-by-time interpretation where useful for projection, supersession-by-new-effective-version, and cancellation-before-effective if that operation is supported.

Audit records actor/system actor, policy/stream/version, domain/key/target, effective time, change reason, previous/new references, request/correlation context, and must not replace immutable PolicyVersion history.

## Policy and configuration implications

This feature implements F6 governance. Only `POLICY` enters Policy Center. `INVARIANT`, `OPERATIONAL_DECISION`, and `DEPLOYMENT_CONFIG` remain outside it.

The first candidate domain adapter is Workforce `PA_EVENING_SHIFT @ CENTER`. Exact payload validation and Impact Preview belong to Workforce.

## Errors and observability

Expose stable outcomes for policy/stream/version not found, invalid target, invalid payload, stale revision, invalid effective timeline, duplicate Draft, unauthorized action, unavailable Impact Preview, and dependency failure. Preserve diagnostic details privately with correlation IDs; do not leak D1/raw domain internals.

## Required tests

Before local integration, automated tests must cover at least:

- logical stream uniqueness including null-target normalization;
- one-Draft-per-stream invariant;
- stale expected revision conflict;
- idempotent create/update/publish retry behavior;
- published version immutability;
- chronological publish timeline validation;
- Current/Upcoming/History derived correctly across effective-time boundaries without status-flip jobs;
- historical resolution returns the version that governed a supplied past instant;
- Access deny when `workforce.policy.manage @ GLOBAL` is absent;
- non-GLOBAL use of the permission denies;
- state mutation + audit atomicity;
- Center target validation uses canonical CenterId, not display name/key;
- Center-targeted local-time interpretation uses `Center.timeZone`;
- domain payload validation and advisory Impact Preview are delegated to Workforce rather than interpreted generically;
- previously published/historical records are not silently mutated by preview or a new future version.

## Validation commands

Use repository-standard checks including:

```text
npm run verify
local D1 migrations on isolated/local database
Policy Center unit/integration tests
TOS Founder Policy Center E2E against local Core
```

No production migration or deployment is authorized by this handoff.

## Rollout and rollback safety

Implement schema/kernel first, then one Workforce adapter, then TOS real-data integration. Keep prototype mock data out of canonical persistence. Do not expose Policy Center through public HTTP transport.

Published history must not require destructive rollback. A code rollback must preserve already-written policy history and fail safely if a newer schema/contract cannot be interpreted.

## Implementation stop conditions

Stop and report rather than invent behavior if:

- Access Control runtime is not available for protected operations;
- canonical Center target/timezone cannot be resolved for the first Workforce adapter;
- a requested policy requires an unapproved universal target inheritance rule;
- D1 atomicity cannot preserve revision/timeline/state+audit invariants;
- a domain policy payload/preview contract is unresolved;
- implementation would require rewriting effective historical versions;
- a product decision differs from the approved Founder UX/spec.

## Definition of Done

The runtime is locally integrated only when policy stream/version persistence, effective-time resolution, domain definition registry, protected query/command contract, audit/idempotency/concurrency behavior, one real Workforce policy adapter, and TOS real-data integration pass required tests without unresolved P0/P1 drift.

## Independent audit

Before staging/production readiness, a fresh reviewer/agent compares approved Policy Center semantics against schema/code/tests and the TOS implementation. Production promotion remains a separate Founder-authorized action.
