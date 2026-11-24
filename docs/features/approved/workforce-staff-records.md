---
title: Workforce Staff Records
document_type: FEATURE_SPEC
feature_id: workforce-staff-records
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
---

# Workforce Staff Records

## Local integration checkpoint — 2026-08-31

PR #417 completed the bounded native Staff Records contract and passed focused/full validation plus independent PRE-MAIN audit with no unresolved P0/P1. After PLT-RELEASE independently consumed `feature-governance 11 -> 12`, the Founder explicitly approved serializing both protected registry changes as `feature-governance=13` while preserving Staff-owned `workforce=2`, PLT-RELEASE, and WFM-STAFF `LOCAL_INTEGRATED`. Subsequent WFM-ONB operator-shell movement did not alter Staff Records runtime semantics or contract epochs.

Canonical state is now `IMPLEMENTED` / `LOCAL_INTEGRATED`. This does not authorize staging or production deployment. Audit evidence: `docs/features/audits/workforce-staff-records-pre-main-audit-2026-08-31.md`.

## Founder amendment — 2026-09-28 — private Staff data read

The Founder authorizes a bounded BO-only read capability for CCCD and Bank data under one new canonical permission: `staff.record.private.view`. Ordinary `staff.record.view` MUST remain an operational-profile read and MUST NOT surface full CCCD, Bank data, private document object keys, URLs, or bytes.

The private projection is explicit-action only, audited without PII values, and supports only GLOBAL or CENTER scope. CENTER access requires the exact request Center plus a current direct active CENTER RoleAssignment for the target Staff's linked active Access User at that Center; shift history, timekeeping, classes, PATH/RUNNING_CLASS grants, department, labels, and UI state are not Staff-center authority. Missing or ambiguous target Center context fails closed.

Approved Staff registration encrypted PII is the source for registration-time CCCD/Bank values. Existing canonical Staff government-ID fields may supply CCCD when no approved registration payload exists; Bank data without an approved secure source is null. Protected CCCD documents remain private, server-authorized, proxied with `private, no-store`, and never expose R2 object keys. No Bank editing, payroll semantics, document lifecycle expansion, role-name checks, or default Manager grant is authorized.

## Intent and behavior

Provide native Staff CRUD/profile and private documents without Staff/User data migration. Fields are display label, active/inactive status, email, mobile, employment type, department, role label, DOB, gender, government ID, issue date/place, legal address, and start date. These support current staff identity/profile needs only. `App Access` and `Companion Access` are removed because authorization is canonically owned by Access Control.

Contracts: create, authorized full get, narrow internal directory list, allowed profile update, activate/deactivate, self get/update, and native document upload/list/get. Replacement/revision/delete are deferred. User↔StaffMember link remains Access-owned.

## Platform Foundations Review

### F1 — authority and identity
Workforce owns UUIDv7 StaffMember/Profile and UUIDv7 StaffDocument metadata. No Notion or `legacy_id_mappings` dependency exists. Object keys contain canonical IDs only.
### F2 — access and trust
BO CRUD uses minimal `staff.record.*` permissions. Broad directory reads require explicit internal authorization and omit DOB, mobile, government ID/address and documents. Self profile uses `staff.profile.view_self`/`update_self` with `SELF_STAFF_ONLY`. Documents are private and server-authorized.
### F3 — lifecycle and time
Staff is active/inactive. Create/update/document timestamps are canonical UTC. No hard delete; document replacement/delete are deferred.
### F4 — mutation safety
IDs are server-owned. Status and metadata constraints fail closed. Document side uniqueness prevents ambiguous current government-ID files; failed metadata commit leaves an object requiring operational cleanup, not public exposure.
### F5 — audit and provenance
Privileged create/update/status and self profile update emit audit events containing field names, not PII. Native document metadata records creator and time; source provenance does not exist.
### F6 — policy/configuration
Identity/privacy are INVARIANT; CRUD/link/upload are OPERATIONAL_DECISION; D1/R2 bindings are DEPLOYMENT_CONFIG; no POLICY.
### F7 — errors/observability
Stable validation/conflict/not-found/inactive/forbidden/storage/integrity outcomes exclude PII, object keys, URLs and bytes from logs.

## Acceptance and non-goals
Fresh migrations, native CRUD/lifecycle/self projections/private storage and boundary tests pass. Payroll, leave, scheduling, public files, Notion, data import, replacement/delete and production resources are excluded.

## 2026-11-24 — PAP-1537 Staff–Center affiliation (PAP-220 Staff)

Workforce owns the additive versioned current/ended membership relation between canonical Staff and Center. A Staff member may belong to multiple Centers without an Access account. Each pair has at most one active episode; new episodes after ending retain historical rows. A new membership requires active Staff and Center at commit, immutable provenance, an audited actor and an initial version of one. Ending is a versioned terminal transition; no hard delete, replacement or reopening. The application command must use canonical authorization, an idempotency receipt and CAS; the schema does not grant permissions.

The membership relation is not a RoleAssignment, login credential, Person identity, private-data entitlement or staffing inference from shifts/payroll. Existing Access and BO private data rules remain unchanged; no automatic grants, legacy backfill or registration writer changes. PAP-2358 owns composition of the existing Staff/Person and optional Access creation services; PAP-1536 owns separate directory authorization/projection.

Migration 0203 is additive; schema epoch 145. Local synthetic SQLite lifecycle and FK tests are registered in migration portability verification. Official local D1 replay and guarded CI/CD remain required before staging acceptance.
