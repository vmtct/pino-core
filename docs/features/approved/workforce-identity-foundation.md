---
title: Workforce Identity Foundation
document_type: FEATURE_SPEC
feature_id: workforce-identity-foundation
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved 2026-08-20 bounded identity migration decision
surfaces: pino-core
related_adrs:
code_modules: src/modules/workforce
---

# Workforce Identity Foundation

## Intent

Break the Access/Workforce dependency cycle by making minimal StaffMember identity and lifecycle authoritative in Core while full Workforce Scheduling remains proposal-only.

## Behavior

Core stores StaffMembers, imports reviewed Notion Staff identity records idempotently, and supplies authoritative ACTIVE proof to Access. Import has separate plan and apply phases. Apply is local tooling/runtime capability only; production import is not authorized.

## Domain Rules

- Workforce owns `StaffMember`; Access owns `User`; they are distinct and optional on either side.
- Every StaffMember has a fresh Core UUIDv7. Notion page ID is an immutable external mapping only.
- `User.staffMemberId` is an explicit, unique, server-authoritative link. Email, name, mobile and old `User ID` never prove the link.
- TOS requires ACTIVE User, linked ACTIVE StaffMember, and a normal effective TOS/BOTH grant with valid scope/context. Founder is not a bypass. BO remains independent behind `team.bo.access`.
- After verified cutover, Core is authoritative for StaffMember identity/lifecycle. Other Staff/HR/ops fields remain outside this slice.

## UX Implications

None. This slice adds no Team navigation or UI.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Workforce/Core owns `StaffMember(id, displayLabel, status, createdAt, updatedAt)`. IDs are UUIDv7. Exact imported source fields are Notion page `id`, `Name`, and `Employment Status`; mapping uses shared `legacy_id_mappings` with source system `notion`, configured Staff database/data-source scope, and entity kind `staff_member`. Access consumes an application proof provider and never queries Workforce persistence.

### F2. Access Control, Actor Context, and Trust Zone

This is internal composition only. No public or Team CRUD transport is added. TOS server entry obtains proof for the linked canonical ID and denies missing/inactive/mismatched proof before permission evaluation. BO semantics are unchanged. Production import requires a separately authorized operator procedure.

### F3. Lifecycle and Time

Lifecycle is `active | inactive`; this slice supports imported initial state and current proof only. Timestamps are canonical UTC creation/update instants. Hard delete and employment history are not implemented.

### F4. Mutation Safety, Idempotency, and Concurrency

Plan rejects duplicate source IDs, unsupported status, and conflicting mappings. Apply inserts each new StaffMember and immutable mapping in one D1 batch. Existing exact mappings are unchanged; mapping/link uniqueness plus the authoritative composition contract fail closed under races without cross-module persistence queries. A plan must be regenerated after conflict.

### F5. Audit and Change Provenance

The immutable legacy mapping records source provenance. Explicit User-to-StaffMember provisioning is an Access-owned mutation composed with authoritative Workforce proof and atomically emits `ACCESS_USER_STAFF_MEMBER_LINKED`. No public/UI endpoint or lifecycle mutation is added; a future lifecycle command must add its own atomic actor audit.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

Identity separation, UUIDv7 IDs, explicit links, ACTIVE proof, fail-closed import, and no Founder bypass.

#### `POLICY`

None.

#### `OPERATIONAL_DECISION`

Reviewed source rows selected for an authorized import and explicit User-to-StaffMember provisioning.

#### `DEPLOYMENT_CONFIG`

Notion Staff source scope/credentials and target D1 environment. They do not authorize a production run.

### F7. Errors, Observability, and Operational Failure

Stable outcomes include `WORKFORCE_STAFF_MEMBER_NOT_FOUND`, `WORKFORCE_STAFF_MEMBER_INACTIVE`, and fail-closed import conflict/ambiguity/status codes. Diagnostics may include source page ID and request ID, never tokens or unrelated personal fields. Notion is not a request-path dependency; credential/read failure blocks planning, not TOS proof from Core.

## Acceptance Criteria

- All required UUID, lifecycle, import, ambiguity, linking, TOS/Founder/BO, similarity, boundary, and fresh-migration tests pass.
- Access request composition uses Workforce proof instead of deliberate null proof.
- `workforce-scheduling` remains `PROPOSAL_ONLY`; no UI, scheduling, capability, check-in/out, production or Notion write ships.

## Non-goals

Full Workforce Scheduling, StaffCapability, planning, ShiftTemplate, policy runtime, coverage, HR/payroll/leave/timesheets, Team UI, check-in/out state, legacy bearer removal, deployment, production migration/import, Notion writes, DNS and Cloudflare mutations.

## Technical Readiness

All product decisions for this bounded slice are resolved by the Founder amendment and approved Staff migration decision. Migration follows canonical `0009` as `0010`; existing legacy mapping and Access boundary are suitable. No ADR change is required because this materializes already-approved ownership and identity doctrine.

## Related

`docs/founder-product-decisions-2026-08-20.md`, `docs/features/approved/tos-access-control.md`, `docs/features/proposals/workforce-foundations-review.md`, and `docs/features/proposals/workforce-scheduling.md`.

## Registry update requirement

Registered as `workforce-identity-foundation`.
