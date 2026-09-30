---
title: Workforce Staff Records Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-staff-records
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
parent_spec: docs/features/approved/workforce-staff-records.md
---

# Workforce Staff Records Runtime Handoff v1

## 2026-09-28 bounded implementation packet — Staff private data view

Implement `staff.record.private.view` as BO read-only authority with GLOBAL/CENTER scopes. Remove sensitive CCCD fields from ordinary Staff-record projection, add an exact-Staff private projection plus protected CCCD document read, audit each successful reveal without PII, and add explicit-reveal BO Staff-detail UI. CENTER authorization must verify the target Staff has a current direct active CENTER RoleAssignment at the exact Center; no inferred Center relationship is permitted. Reuse approved registration encrypted PII and private document storage; do not add Bank editing/payroll semantics or Production mutation.

Required negative coverage: no permission, wrong/missing Center, target without direct Center assignment, ordinary profile read, wrong-target document read, ciphertext/object-key leakage, and UI prefetch.

## Implementation completion checkpoint — 2026-08-31

The bounded Core runtime is implemented and locally integrated. Focused/full validation and the independent PRE-MAIN audit pass with no unresolved P0/P1. No staging or production readiness is claimed by this handoff. Evidence: `docs/features/audits/workforce-staff-records-pre-main-audit-2026-08-31.md`.

## Purpose
Implement the bounded native Staff CRUD/profile/private-document foundation.
## Scope
Greenfield `0011`, native application/repository contracts, BO permissions, self profile, private R2 upload/list/get, governance and tests.
## Non-goals
Notion/legacy import, scheduling, payroll/leave, UI, document replacement/delete, deployment and production resources.
## Dependencies and prerequisites
Workforce identity remains LOCAL_INTEGRATED; Access remains PARTIAL but supplies User/link/authorization.
## Module and ownership boundary
Workforce owns Staff/Profile/document metadata and storage port. Access owns User/link/authorization. Team apps consume private Core contracts.
## Canonical model and contracts
Use the fields and operations in the parent spec. IDs are server-generated UUIDv7. Bytes are never in D1.
## Persistence and migration
Rewrite never-shared `0011` under ADR 0025. Final schema has no source columns/tables or Staff mappings. Fresh `0001..0011` must pass.
## Access and trust boundary
BO CRUD uses `staff.record.view|create|update|status.manage`. Self uses existing SELF_STAFF_ONLY permissions. Broad projection is narrow. Private delivery is `no-store` and has no public URL.
## Lifecycle and time
Native active/inactive; UTC timestamps; no hard delete or document revision semantics.
## Mutation safety and concurrency
Server IDs and D1 uniqueness/check constraints fail closed. Link remains Access-owned and unique.
## Audit and provenance
Audit native privileged/self mutations without PII. No migration provenance.
## Team Surface Decision
No UI/navigation in Core.
## Policy and configuration implications
Privacy/identity are invariants; operations are operational decisions; bindings are deployment config.
## Errors and operational failure
Stable non-secret validation/conflict/authorization/storage/integrity errors; no PII logs.
## Required tests
Native User and Staff UUIDv7, CRUD/status, optional sides, explicit linking/no similarity, TOS/Founder semantics, narrow broad/self projections, private object key/no-store/no binary, no Staff mappings/importer, migrations and boundaries.
## Validation commands
`npm run verify`, fresh isolated D1, exact-head CI.
## Rollout and rollback safety
Disposable local DB reset only; no shared/production mutation.
## Implementation stop conditions
Stop for scheduling, invented HR semantics, document replacement/delete semantics, public storage, or production mutation.
## Definition of Done
Code/migrations/docs/tests align and independent pre-main audit has no P0/P1.
## Independent audit
Fresh reviewer compares exact-head artifacts before merge.
