---
title: Workforce Staff Records
document_type: FEATURE_SPEC
feature_id: workforce-staff-records
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: READY_FOR_CODEX
canonical_repo: pino-core
---

# Workforce Staff Records

## Intent and behavior

Extend the implemented Workforce Identity Foundation into the current operational Staff record without changing canonical identity. Core owns normalized Staff/Profile fields and private document metadata. Notion is one-time read-only migration input and never a request-path dependency.

Source inventory is fail-closed and preserves: Name, User ID, Email, Mobile, Employment Status, Department, Functions, Programs, App Access, Companion Access, DOB, Gender, CCCD, ID Issue Date/Place, LEG Address, ID Documents, Employment Type, Start Date, and Role. Duplicate Staff/Profile values resolve to one owned field; conflicting non-empty values stop import. Unmapped Functions/Programs retain label, source legacy ID, order, and provenance only; they are not runtime canonical relations.

## Platform Foundations Review

### F1 — authority and identity
Workforce owns the existing UUIDv7 `StaffMember` and its operational profile. Notion page IDs occur only in `legacy_id_mappings` or import provenance. Documents have UUIDv7 metadata IDs; keys contain only canonical IDs.

### F2 — access and trust
Contracts are private staff/internal. Broad lists exclude DOB, government ID, legal address, Mobile and document metadata. Self profile read/update requires `staff.profile.view_self` / `staff.profile.update_self` with `SELF_STAFF_ONLY`; document reads require the same canonical principal and server-side self check. No client-supplied staff target is authoritative.

### F3 — lifecycle and time
Existing active/inactive Staff lifecycle remains. Source and import timestamps are preserved separately. Documents are immutable metadata revisions; hard deletion is outside this cutover.

### F4 — mutation safety
Import phases are inventory, plan, dry-run, apply, verify, cutover. Checksums and immutable mappings make retries idempotent. Ambiguity, duplicate identity, conflicting normalized fields, or invalid dates fail closed.

### F5 — audit and provenance
Every imported scalar/source value and document retains source scope/page/property provenance. Profile updates and protected document delivery record stable actor/target metadata without PII payloads.

### F6 — policy/configuration
Identity separation, privacy and private storage are INVARIANT. Import selection is an OPERATIONAL_DECISION. Notion credentials, source IDs, D1 and private R2 bindings are DEPLOYMENT_CONFIG. No Founder-editable policy is introduced.

### F7 — errors/observability
Stable validation, conflict, not-found, inactive, forbidden, object-missing and integrity errors are returned without raw D1, token, government ID, address, Mobile, file URL or document bytes in logs.

## Acceptance and non-goals

Fresh migrations, complete-field fixtures, conflict/idempotency tests, narrow responses, private object authorization and protected readability must pass. Payroll, leave, public URLs, Notion writes, production resources and future scheduling semantics are excluded.
