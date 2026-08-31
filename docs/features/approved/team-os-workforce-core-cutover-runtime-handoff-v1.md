---
title: Team OS Workforce Core Cutover Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: team-os-workforce-core-cutover
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/team-os-workforce-core-cutover.md
---

# Runtime handoff

## Purpose

Implement only the private Workforce service-binding contract and the Team OS `Ca làm` cutover described by the parent spec. Reuse canonical Access, Staff Records, Operating Cycle, Shift Operations, Policy Center adapters, and Timekeeping services. Never expose this contract through public fetch, accept a StaffMember target for self-service, query Core D1 from Team OS, retain a Notion fallback, seed shared policy, deploy, or implement Workforce Scheduling.

## Scope

Canonical principal/session context, self profile, own final assignments, Availability, Check-in/out, and Timekeeping history.

## Non-goals

No Scheduling, CoverageDemand, payroll, leave, correction/reopen, Learning, Pinoria, migration, policy seed, deployment, or unrelated navigation change.

## Dependencies and prerequisites

Use the registered Access, Workforce Identity/Staff Records, Operating Cycle, Shift Operations, Timekeeping, Center Identity, and bounded Policy Center contracts. Access may remain globally PARTIAL.

## Module and ownership boundary

Core owns identity resolution, authorization, Workforce semantics, persistence, and policy decisions. Team OS owns only Cloudflare Access verification, private binding adaptation, and presentation.

## Access and trust boundary

Verified external identity crosses the private service binding. Core resolves an ACTIVE User and linked ACTIVE StaffMember per request. Every self operation derives the Staff target from the principal and denies without current TOS entitlement and feature permission.

## Lifecycle and time

Preserve native Staff status, final ACTIVE assignments, `DRAFT -> SUBMITTED` Availability, `OPEN -> CLOSED` Timekeeping, optimistic versions, Center timezone, and effective Policy Center resolution.

## Mutation safety, idempotency, and concurrency

Existing Core D1 constraints and atomic batches remain authoritative. Team OS adds no write-side business rule or retry fallback.

## Audit and provenance

Existing Core audit events remain atomic with their owning mutations. Do not persist transient IP/location evidence or create Team OS canonical audit state.

## Policy and configuration implications

Capability values for Availability and Timekeeping remain effective-dated policy with no default allow and no shared seed. Bindings and Access issuer/audience are deployment configuration. Scheduling remains separate.

## Persistence and migration

No new domain table and no legacy data migration. Remove Staff/Workforce Notion runtime paths; use existing Core tables only through application services.

## Errors and observability

Map authentication, authorization, policy unavailable/denied, stale revision, conflict, and Core unavailability to controlled non-secret Team OS states. Preserve request IDs.

## Required tests

Required validation includes old-bearer denial; unknown/inactive/unlinked identity denial; Founder using the real linked Staff path; self-only profile/schedule; optimistic Availability; policy-unavailable denial; one OPEN Timekeeping session; no Workforce Notion imports/env; full Core verify; Team OS lint/typecheck/test/build; and independent PRE-MAIN review.

## Validation commands

Run `npm run verify` in Core and `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` in Team OS.

## Rollout and rollback safety

Prepare coordinated unmerged PRs. Do not deploy, seed policy, mutate shared D1/R2/Access/DNS, or retain a Notion fallback. Rollback is code-only and leaves canonical Core state intact.

## Implementation stop conditions

Stop if verified identity cannot resolve canonically, a required permission lacks authority, policy must be invented, a Core invariant cannot be preserved, or any step requires production/shared mutation.

## Definition of Done

The bounded cutover is locally ready when protected Workforce routes use the private Core boundary, legacy bearer and Workforce Notion paths are absent, required validation passes, and PRE-MAIN has no P0/P1. This does not complete Access Control while BO Access administration remains absent.

## Independent audit

Before either PR is marked ready, compare governance, both repository diffs, authentication/authorization, Notion removal, privacy, policy fail-closed behavior, tests, and scope exclusions. Production promotion remains separately authorized.
