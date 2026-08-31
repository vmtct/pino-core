---
title: Workforce Identity Foundation Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-identity-foundation
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
parent_spec: docs/features/approved/workforce-identity-foundation.md
---

# Workforce Identity Foundation Runtime Handoff v1

## Purpose
Maintain native StaffMember lifecycle/proof and explicit Access linking under the greenfield amendment.
## Scope
UUIDv7 StaffMember create/proof/status, UUIDv7 User provisioning, optional sides, explicit link, tests and governance.
## Non-goals
Legacy/Notion import, similarity linking, scheduling, HR/payroll/leave, UI, deploy and production mutation.
## Dependencies and prerequisites
Identity remains LOCAL_INTEGRATED; Access remains PARTIAL and Scheduling PROPOSAL_ONLY.
## Module and ownership boundary
Workforce owns StaffMember; Access owns User/auth mapping/link. Composition uses typed application contracts.
## Canonical model and contracts
StaffMember has UUIDv7 ID, display label, active/inactive status and UTC timestamps. User is independent; Cloudflare claims map only to User.
## Persistence and migration
Fresh `0001..0011`; no Staff/User dependency on `legacy_id_mappings`; no shared apply.
## Access and trust boundary
Protected BO mutations use explicit permissions. TOS requires real ACTIVE linked Staff plus TOS/BOTH grant. Founder follows the same rule.
## Lifecycle and time
Native create and active/inactive transitions; no hard delete.
## Mutation safety, idempotency, and concurrency
Server IDs, unique link constraint, transactional link/audit, fail-closed conflicts.
## Audit and provenance
Audit native create/status/link; no source provenance.
## Policy and configuration implications
Identity rules are invariants; provisioning/linking are operational; bindings are deployment config.
## Team Surface Decision
No navigation/UI.
## Errors and observability
Stable non-secret errors; no PII logs.
## Required tests
UUIDv7 User/Staff, independent sides, no similarity link, ACTIVE proof, Founder normal semantics, fresh migrations and boundaries.
## Validation commands
`npm run verify`, isolated fresh D1, exact-head CI.
## Rollout and rollback safety
Disposable local databases only; no production/shared action.
## Implementation stop conditions
Stop for scheduling scope, cross-module persistence, similarity linkage, or production mutation.
## Definition of Done
Governance/code/tests align and independent pre-main audit has no P0/P1.
## Independent audit
Fresh reviewer compares exact-head spec, migration, code and tests.
