---
title: MyTime Guest Profile
document_type: FEATURE_SPEC
feature_id: mytime-guest-profile
feature_kind: PRODUCT_CAPABILITY
feature_code: PLT-MYTIME-GUEST
spec_status: APPROVED
implementation_status: IN_PROGRESS
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: PAP-2144 primitive scope; PAP-2145 Founder M1 approval 2026-11-18 #39388
surfaces: pino-core, pino-team-os
code_modules: src/modules/identity, src/transport/bo
---

# MyTime Guest Profile

## Scope classification
PRIMITIVE review classification (not a runtime discriminator). Jira epic code MT-GUEST; canonical feature code PLT-MYTIME-GUEST uses existing PLATFORM domain and Core Identity; no new taxonomy domain. PAP-2146 owns the minimal Core profile, PAP-2147 BO consumer. No downstream projection or workflow.

## Intent
One stable adult Guest profile for an authorized BO Center; independent of purchase, visit, account, participation and Pinoria.

## Behavior
List/detail by explicit authorized Center, create and patch name, gender, phone, optional birthDate, email, note. Home Center immutable in this slice. Four audit metadata fields and redacted canonical change history. BO native Table/Drawer/Detail, name/phone search, gender filter. UI requires name, gender, phone on create; Core accepts structurally safe partial descriptive states per primitive doctrine. Contact values do not establish verified login or ownership.

## Domain Rules
Guest profile references existing canonical Person, one profile per Person. Do not infer or merge Person/Parent by phone or name, or create a duplicate authoritative Person table. New unlinked Person and Guest link/profile creation atomic; explicit cross-role reconciliation outside this slice, never silently infer identity. Contact uniqueness is not global Person identity; same-Center duplicate phone may trigger UI guidance but no backend identity merge or cross-Center leakage. Immutable Center, Person link, IDs; no delete, transfer or lifecycle actions. Server validates supplied field types and bounded values, permits null optional/partial descriptive fields, rejects unknown keys.

## UX Implications
Native BO selected Center only, approved PAP-2145 #39365/#39388. No placeholder fields or tabs; read-only audit values, missing source shown honestly. M1 fixture never shipped.

## Platform Foundations Review
### F1. Domain Authority and Canonical Identity
Identity owns Guest UUIDv7 and Person FK (0086 persons), not a second Person service. Center references existing Center identity; Access owns grants. No Parent or Student writer changes.
### F2. Access Control, Actor Context, and Trust Zone
Private BO only. Existing canonical User + team.bo.access plus distinct registered identity.mytime_guest.view/create/edit keys with GLOBAL/CENTER applicability, exact selected Center and resource Center checks for every read/write. No role-name shortcut, raw public route, account credential changes, default grant expansion, foreign-Center queries, unscoped Staff access or synthetic auth. Contact values accessible to authorized Guest feature readers only; no log/history raw PII.
### F3. Lifecycle and Time
Current mutable primitive, no lifecycle field, delete or transfer. UTC server timestamps, VN presentation. Birth date a date-only value, not inferred age/eligibility.
### F4. Mutation Safety, Idempotency, and Concurrency
Atomic D1 Person/profile/audit/receipt; unique Person link and immutable Center; create command durable idempotency per actor/operation, fingerprint conflict; PATCH expected version guarded in transaction, no partial state/audit, no update on stale CAS or denied access. Replay must reauthorize.
### F5. Audit and Change Provenance
Canonical append-only identity.mytime_guest_created/updated, stable actor/target/Center, timestamp, changed field keys only, redact PII. Actor metadata from trusted canonical User projection (unknown explicit). Scope-gated history same subject, use existing audit source; no shadow business history.
### F6. Policy, Configuration, and Decision Ownership
INVARIANT identity/scope/replay/CAS/audit. OPERATIONAL_DECISION authorized descriptive fields. POLICY none. DEPLOYMENT_CONFIG migration ordinal, runtime and release fences only.
### F7. Errors, Observability, and Operational Failure
Canonical 400 invalid, 401 unauthenticated, 403 unauthorized, 404 unknown/out-of-scope subject as appropriate, 409 CAS/replay conflict; redacted errors with correlation, fail closed and atomic rollback.

## Acceptance criteria
Real local persistence/transport positive and negative tests, exact staged serving and authenticated BO Founder/Manager scoped CRUD + wrong Center/Staff denied, audit readback, native UI integrated and Founder Gate2. Mandatory CI, security and migration controls remain intact.

## Non-goals
No Piano/Acrylic, enrollment, booking, visit, status, participation, account, PLS, Pinoria or feature dependent on them. No Production approval.
