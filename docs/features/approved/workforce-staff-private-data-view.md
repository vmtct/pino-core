---
title: Workforce Staff Private Data View
document_type: FEATURE_SPEC
feature_id: workforce-staff-private-data-view
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved 2026-09-28 bounded Staff CCCD and Bank read contract
surfaces: pino-core, pino-team-os
---

# Workforce Staff Private Data View

## Intent

`WFM-STAFF-PRIV` adds one BO-only, read-only permission: `staff.record.private.view`. It reveals exact Staff CCCD, Bank information, and protected CCCD documents only after an explicit reveal action. Existing `staff.record.view` remains operational-profile authority and must not surface full CCCD or Bank data.

## Scope and trust boundary

- Roles remain configurable permission bundles; no role name, including Manager, implies this permission.
- Allowed permission scopes are GLOBAL and CENTER only.
- GLOBAL may read an exact target StaffMember.
- CENTER requires the actor grant at the exact Center and a current direct active CENTER RoleAssignment for the target Staff's linked active Access User at that Center.
- Do not infer Staff Center from shifts, timekeeping, classes, department, labels, PATH/RUNNING_CLASS assignments, or UI state.
- Missing or ambiguous Center context fails closed.
- Team is presentation/facade only; Core owns authorization, sensitive projection, source resolution, audit and storage access.

## Sensitive source contract

Approved Staff registration encrypted PII is canonical for registration-time CCCD number and Bank fields. Existing Staff-record government-ID fields may supply CCCD data when no approved registration payload exists. Bank fields without an approved secure source are null; never infer them. Approved registration CCCD documents and native Staff private government-ID documents may be exposed only through protected server-authorized delivery.

## Privacy invariants

1. `staff.record.view` never returns full CCCD, Bank fields, private object keys, URLs or bytes.
2. Private metadata and document reads require `staff.record.private.view` in Core.
3. Every successful private reveal is audited with actor, target StaffMember, effective scope and field categories only.
4. Audit/log/error payloads contain no CCCD number, Bank values, ciphertext, object keys, URLs or document bytes.
5. Document bytes are proxied with `private, no-store`, `nosniff`, and no direct R2 URL/object key.
6. UI does not prefetch private data; changing target/scope or hiding the panel clears revealed state.

## Team Surface Decision

BO Staff detail keeps the existing split view. Add one read-only “Thông tin riêng tư” panel with masked idle state, optional Center context from canonical Staff Access assignments, explicit reveal, explicit hide, and protected document links. No new navigation or shell ownership.

## Acceptance criteria

Permission appears in the canonical Access registry and therefore in dynamic Roles UI. Ordinary Staff detail is redacted at the Core service boundary. GLOBAL and exact CENTER authorization paths pass; missing/wrong/inferred Center and wrong-target document reads fail closed. Approved registration PII decrypts only server-side. Legacy Staff without secure Bank source returns null Bank data. Reveal/document audit contains no sensitive value. Team preserves Core denials and does not prefetch.

## Non-goals

No Bank editing, payroll semantics, document replace/delete lifecycle, Staff home-Center model, role auto-grant, role-name checks, Production/staging mutation, merge or deployment.

## Platform Foundations Review

### F1 — Domain authority and canonical identity
Workforce Staff Records remains canonical for StaffMember/profile identity. WFM-STAFF-PRIV owns only the bounded sensitive-read policy/projection and creates no duplicate Staff entity.

### F2 — Access control, actor context, and trust zone
Core enforces BO surface plus `staff.record.private.view`. GLOBAL/CENTER scope is explicit; CENTER also proves target direct active CENTER assignment. Team/browser data is never authorization truth.

### F3 — Lifecycle and time
No business lifecycle is introduced. Sensitive projection is request-ephemeral. CENTER assignment effectiveness is evaluated at request time.

### F4 — Mutation safety, idempotency, and concurrency
No sensitive business mutation exists. Audit append is the only write caused by reveal. Registry reconciliation is additive and existing role grants are not expanded automatically.

### F5 — Audit and provenance
Audit identifies actor, target, scope and category/source without sensitive values. Source is explicitly APPROVED_REGISTRATION or STAFF_RECORD; document metadata omits storage identity.

### F6 — Policy and configuration
Privacy/scope/no-inference rules are invariants; role-to-permission assignment is an operational ACL decision; PII encryption key and private bucket are deployment configuration.

### F7 — Errors, observability, and operational failure
Authorization, not-found, storage/decrypt and integrity failures are stable fail-closed outcomes. Logs/errors exclude CCCD/Bank values, ciphertext, object keys, URLs and bytes.
