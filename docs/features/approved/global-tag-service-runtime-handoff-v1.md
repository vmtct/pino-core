---
title: Global Tag Service Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: global-tag-service
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Subordinate to PAP-2834 and Founder-approved PAP-2835 ADR A1-A7 2026-12-15 14:40 ICT
parent_spec: docs/features/approved/global-tag-service.md
---

# Global Tag Service Runtime Handoff v1

## Purpose

T1/T2 bounded backend implementation, dynamic registry management without per-tag deployment. Canonical source handoff; no runtime grant or delivery approval inferred.

## Scope

PAP-2839 definition persistence and audit receipts; PAP-2840 private native management dispatcher and feature permission declarations. T3-T6 associations, shared UI, pilot and other adapters separate. Preserve PAP-2822 MissionDefinition Global Tag consumer integration (Mission Assignment is keeping), PAP-1491 Specialty Unlock and PAP-2617 Notion canonical publishing.

## Non-goals

No public or BO/TOS management endpoint, UI definition CRUD, record associations or existing consumer mutation, direct D1 business writes, seeded operational tags, policy/status/entitlement behavior, legacy backfill or Production release.

## Dependencies and prerequisites

Core Access Control and Center canonical contracts; DOC-56 T0 read-only inventory and Founder-approved ADR A1-A7. Reconcile current main, actual serving pin, permission registry and protected release queue before shared changes. Separate later consumer gate admission. T0 old schema census is not current migration allocation.

## Module and ownership boundary

src/modules/global-tags owns definition service; existing native Founder Control Plane transport routes only exact global-tags/definitions family. Access Service owns authorization, existing Core audit_events owns immutable audit. Future server-selected native record adapters and projections; no generic polymorphic record writer.

## Persistence and migration

PAP-2844 allocates numbered migration migrations/0224_global_tag_registry.sql after PAP-1387 JIT predecessor and collision verification. Recheck before protected merge/CD. Add global_tag_definitions and global_tag_command_receipts. Use existing D1AtomicWriter and audit_events. Actor-scoped unique idempotency key; separate receipt table because current command_receipts has one subject per command scope. Snapshot original response and stable actor/tag IDs; no hard delete. Test supported D1 changes() behavior and transaction rollback on actual guarded local Worker before release.

## Access and trust boundary

Require active actual GLOBAL system Founder through authenticated native RPC; dedicated global_tag.definition.view and global_tag.definition.manage; no custom role grants or UI applicability declaration. Check actor matches context and recheck protected Founder within atomic write and before return. Staging/development only. No caller-provided actor ID, permission, or Center override. Consumer read rights are not management rights and are deferred to record adapters.

## Lifecycle and time

ACTIVE create; label/description/color CAS updates; irreversible ARCHIVED, retain stable ID/key and original snapshots. Server UTC instant. No implicit reactivation or key reuse.

## Mutation safety and concurrency

Strict DTO, bounded key/label/description/color, expectedVersion, server-side replay fingerprint. Atomic state/audit/receipt; concurrent create and CAS loser leave no side effects. Exact replay original result, changed payload conflicts. Commit guard rejects revoked Founder.

## Audit and provenance

Native audit_events records request, actor, action, subject, version, environment and UTC time. Immutable actor-scoped receipts preserve exact original snapshot. Avoid unrelated personal data or secrets.

## Policy and configuration implications

Global tags are descriptive metadata. No permission, category, reward, PLS, credit, assignment or entitlement inference. New tag is a data operation after release; new record type requires a native adapter. No change to published contracts or existing permission grants.

## Errors and observability

Typed 400/403/404/405/409/422 and safe 500 on infrastructure failure; request ID. Fail closed missing role, grant, scope, environment, invalid DTO and stale revision. No SQL or credentials in response.

## Required tests

Local domain, SQLite D1 adapter and native dispatcher tests, then real local workerd D1 and full repository validation. Positive active Founder management, normalized collision, original replay, concurrent writes, revocation race, rollback faults, wrong role/Center/inactive/expired/mismatched actor, no public route. Authenticated Staging synthetic fixture read/write/reload, no non-Founder or Production access, exact CI/CD/served SHA. No tag-specific PR on later metadata creation. FE tests and M1 gates separate.

## Validation commands

Focused ops/pap2839-global-tag-contract.node-test.mjs, ops/pap2839-global-tag-registry.node-test.mjs, ops/pap2840-global-tag-founder-api.node-test.mjs and ops/pap2840-global-tag-workerd-d1.node-test.mjs; types/typecheck, lint, verify:feature-contracts, verify:access-registry-control-plane-v2, verify:migrations:portable, native Worker integration, protected PR/Main CI and guarded Staging CD.

## Release risk classification

Class C P1 due to privileged permission additions and new persisted data. No broadened role grants. Actual source/permission governance and exact release policy validation required.

## Rollout and rollback safety

Expand additive schema before mount; fail closed when absent. Roll back runtime exposure without destroying registry or audit. No destructive rollback, no dual write, no consumer rollout. Preserve all existing Staging/Production resources.

## Implementation stop conditions

Conflicting shared registry/router/migration writer, missing feature registration, unverified serving baseline, missing permission admission, required tests/gates pending, unknown effect or provider STOP. Do not reserve shared ordinal or retry prohibited operation.

## Definition of Done

T1/T2 exact native code and migration, protected CI/CD and authorized Staging management G4 evidence. T3-T6 separately admitted. No claim of FE completion, school validation, consumer activation or Production.

## Independent audit

Verify scope, source permissions, native dispatcher, D1 schema, atomic CAS/replay and negative ACL against current main and exact served pins. Independent human review N/A_BY_SOLO_FOUNDER.
