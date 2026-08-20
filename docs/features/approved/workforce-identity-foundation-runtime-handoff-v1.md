---
title: Workforce Identity Foundation Runtime Handoff v1
document_type: CODEX_HANDOFF
feature_id: workforce-identity-foundation
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_CODEX
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved parent feature spec
parent_spec: docs/features/approved/workforce-identity-foundation.md
---

# Workforce Identity Foundation Runtime Handoff v1

## Purpose

Authorize only the minimal Core StaffMember identity/lifecycle, Notion import, explicit Access link boundary, and TOS proof composition needed to unblock Access.

## Scope

Migration `0010`; Workforce domain/application/D1 adapter; shared legacy mapping reuse; plan/apply importer over exact adapter-shaped records; Workforce proof provider; Access request-path composition; tests and governance.

## Non-goals

All scheduling, StaffCapability, policy, coverage, HR, Team UI, check-in/out, legacy bearer cutover, deployment, production import/migration and Notion writes.

## Dependencies and prerequisites

`center-identity` must remain `LOCAL_INTEGRATED`. `tos-access-control` may remain `PARTIAL/READY_FOR_CODEX`: this slice supplies its missing StaffMember proof and does not weaken its remaining LOCAL_INTEGRATED requirements. `workforce-scheduling` remains proposal-only.

## Module and ownership boundary

`src/modules/workforce` owns StaffMember and its table. Access owns User/link persistence. Composition uses a typed proof provider. Neither module imports the other's D1 repository or queries the other's tables.

## Canonical model and contracts

`StaffMember`: UUIDv7 `id`, required operational `displayLabel`, `active|inactive` status, UTC `createdAt/updatedAt`. Import input contains only `pageId`, `name`, `employmentStatus`. Proof returns canonical ID plus active boolean. User link remains explicit `access_users.staff_member_id`.

## Persistence and migration

Create `workforce_staff_members`; enforce UUIDv7/status/label; reuse immutable `legacy_id_mappings`. Access persists its optional unique link only after the application composition service obtains authoritative Workforce proof; no cross-module trigger/query is allowed. Fresh `0001..0010` must apply portably. No production apply.

## Access and trust boundary

TOS requires ACTIVE User + linked ACTIVE StaffMember proof + normal TOS/BOTH effective grant/scope/context. Missing/inactive denies immediately. Founder follows the same rule. BO remains `team.bo.access`. No `team.tos.access`.

## Lifecycle and time

Current `active|inactive`, UTC timestamps, no destructive delete. Rich employment history is deferred.

## Mutation safety, idempotency, and concurrency

Dry-run plan first. Reject duplicate source IDs and conflicts. Apply StaffMember+mapping atomically; immutable/unique mapping constraints close races. Retry after successful apply is unchanged.

## Audit and provenance

Mapping metadata records exact source fields. No interactive mutations are exposed. Future lifecycle/link commands require atomic audit.

## Policy and configuration implications

Identity rules are invariants; selected reviewed import rows and link provisioning are operational decisions; credentials/source scope/environment are deployment config; no policy is introduced.

## Team Surface Decision

`NOT_APPLICABLE` for presentation/navigation. This bounded slice is registered on `pino-core` only and creates no TOS or BO UI, route tree, app family, footer, sidebar, or device-specific composition. It affects the existing TOS authorization boundary only by supplying authoritative `StaffMemberAccessProof`; that does not make the capability a DUAL Team surface. Existing Access Control surface semantics remain authoritative: derived TOS entry and explicit `team.bo.access` for BO.

## Errors and observability

Use stable not-found/inactive outcomes and fail-closed import errors. Never log Notion tokens or profile data. Notion availability is not in the TOS request path.

## Required tests

UUIDv7, lifecycle proof, idempotent import, ambiguity/conflict, both optional identity sides, ACTIVE linked allow, inactive/missing/Founder deny, Founder normal allow, BO unchanged, no similarity link, boundary validation, portable/fresh migrations.

## Validation commands

`npm run verify`, `npm run verify:feature-contracts`, `npm run verify:migrations:portable`, and isolated fresh local D1 migration apply.

## Rollout and rollback safety

Additive migration. Rollback before cutover is code rollback plus disposable local DB reset only. Production migration/import and Notion writes are not authorized.

## Codex stop conditions

Stop for unknown source status/schema, ambiguous/conflicting mapping, need for email/name linking, production credentials/run, cross-module persistence coupling, new Team navigation, StaffCapability or scheduling semantics.

## Definition of Done

Governance is canonical, code remains bounded, tests and exact-head gates pass, independent PRE-MAIN audit has no P0/P1, and Access can consume authoritative proof while remaining truthful about its other incomplete gates.

## Independent audit

A fresh reviewer must compare spec/handoff with migration, code and tests before merge readiness. Production requires a separate exact-release audit and Founder instruction.
