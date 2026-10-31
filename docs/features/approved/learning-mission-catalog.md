---
title: Global Mission Definition Catalog
feature_id: learning-mission-catalog
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: PAP-1188 CANON V2.0, PAP-1191 and authorized PAP-1206 Founder directive 2026-10-31
surfaces: pino-core, pino-team-os
related_adrs: docs/adr/0001-modular-monolith.md, docs/adr/0002-canonical-ids.md, docs/adr/0003-d1-transaction-boundary.md
code_modules: src/modules/learning-mission; src/transport/ho/learning-mission-transport.ts
---

# Global Mission Definition Catalog

## Scope classification

`PLT-MISSION` / `learning-mission-catalog` registers the existing PAP-723 Core owner and the PAP-1206 HO writer cutover. This source contract records the narrow implementation of the current Jira authority: [PAP-1188](https://vmtct97.atlassian.net/browse/PAP-1188), [PAP-1191](https://vmtct97.atlassian.net/browse/PAP-1191), [PAP-1206](https://vmtct97.atlassian.net/browse/PAP-1206). Jira remains the effective feature specification. Assignment, Result, Diary and UI are separate scopes.

## Behavior and API contract

The existing private `FounderControlPlane.execute` / `executeWithStaffPassword` dispatches `learning/missions`. No public HTTP or BO mutation route exposes this handler.

- GET collection: `search`, `status=ACTIVE|INACTIVE`, `level`, `pathProgramId`, `limit` (1-100, default 50), `offset` (default 0). Returns `{data: MissionRecord[]}`.
- GET `learning/missions/{id}`: canonical Mission record or 404.
- POST collection: full MissionDefinition input and `idempotencyKey`; returns 201 `{data: MissionRecord}`.
- PUT `learning/missions/{id}`: full input, positive integer `expectedVersion` and `idempotencyKey`; returns updated record/version. Archive uses this command with `status: INACTIVE`, retaining all other fields. Read current record before editing; stale CAS returns 409.
- DELETE is unsupported (405); migration 0117 independently prevents physical DELETE. No safe-delete claim.

Input fields: code, name, level (1-5), status (ACTIVE/INACTIVE), plsValue (nonnegative safe integer); optional description, guideline, paperSize (B5/A4/A3/null), pathProgramId/pathKeySnapshot, prerequisiteMissionId/prerequisiteCodeSnapshot. Code normalizes to globally unique uppercase. Missing soft links produce existing diagnostics rather than blocking local truth. IDs are stable UUIDv7. Record includes version, createdAt, updatedAt and reconciliation diagnostics.

BO continues existing GET lookup using `catalog.learning.view` and BO entitlement; all BO definition mutations return 403 even for Founder. TOS retains its authorized active-list/detail lookup. Unrelated learning catalog permissions and routes are unchanged.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Existing `MissionCatalogService`, `learning_missions`, stable IDs, and migrations 0117/0149 remain authoritative. No second schema, seed, backfill or data mutation; preserve the 51 existing records. Assignment references remain intact.

### F2. Access Control, Actor Context, and Trust Zone

Founder control-plane authentication plus live active User and system Founder GLOBAL role admission is mandatory. An arbitrary GLOBAL admin/Manager/Staff permission grant does not confer HO admission (current PAP-1057). Reads require `catalog.learning.view` at GLOBAL; mutations require registered `learning.mission.manage` at GLOBAL. Registry surface BO follows existing internal permission vocabulary; it does not expose a BO writer. Server maps the verified Founder subject to the canonical user actor; clients cannot supply audit actor. Missing/inactive/revoked/expired/Center-only authority is denied before reading or writing Mission data. BO/TOS consumers retain their existing independent surface/action checks. UI belongs PAP-1207/PAP-1210 and must accurately show denied/read-only states.

### F3. Lifecycle and Time

ACTIVE/INACTIVE lifecycle; Archive is INACTIVE through the same versioned update. UTC created/updated instants and history remain. No physical deletion or cascade and no change to assignment/result history.

### F4. Mutation Safety, Idempotency, and Concurrency

Existing D1 batch atomically commits state, guarded audit and receipt. Positive expectedVersion/CAS conflicts return 409, including raced updates; failed transactions emit no success audit. HO keys are actor-bound and fingerprints include method/path/body; reuse with another payload returns 409. No automatic retries bypass authorization.

### F5. Audit and Change Provenance

Existing `learning.mission_created` and `learning.mission_updated` events retain canonical user actor, request ID and before/after. Archive is an update with INACTIVE after-state. No fabricated audit/history.

### F6. Policy, Configuration, and Decision Ownership

INVARIANT: global canonical identity, HO writer, server ACL, local validation, CAS and no physical DELETE. OPERATIONAL_DECISION: create/edit/archive by the authorized Founder. POLICY: NOT_APPLICABLE; no new configurable business policy. DEPLOYMENT_CONFIG: existing private service bindings; no binding/secret/account changes in this task.

### F7. Errors, Observability, and Operational Failure

400 invalid input/pagination/version/UUID; 403 live authorization failure; 404 absent Mission; 405 unsupported HO method; 409 duplicate Code, stale CAS or conflicting replay. Normal Founder envelope retains requestId. Database failure propagates as real failure, never synthetic success. No secrets in audit.

## Acceptance and delivery state

SQLite-backed tests cover real persistence, lifecycle, actor/audit, replay, validation, permission denial and consumer lookup; existing service tests cover a concurrent loser rollback. Source-only verification is distinct from exact-head CI, merged main, serving SHA and authenticated Staging acceptance. No deployment/data writes authorized. Current local main ref is stale; inspected `origin/main` and worktree HEAD both equal requested SHA 369b15f94d61a8d55ae65aa57ab6393e100f6af9.
