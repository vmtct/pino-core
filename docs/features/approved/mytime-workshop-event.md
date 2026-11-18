---
title: MyTime Workshop Event Instance
document_type: FEATURE_SPEC
feature_id: mytime-workshop-event
feature_kind: PRODUCT_CAPABILITY
feature_code: PLT-MYTIME-WORKSHOP
spec_status: APPROVED
implementation_status: IN_PROGRESS
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: PAP-2158; PAP-2161 comment 40069; PAP-2163
---

# MyTime Workshop Event Instance — MT-WORKSHOP

Founder approved M1 native HO CRUD and BO Center read-only. The branch-local registry and F1–F7 review record that decision. Actual storage, ACL, integration and release are not asserted.

## Scope and ownership

Core owns a dated workshop event instance, independent from Guest booking and
execution. Existing learning Mission, Specialty V2, Center and Workforce
StaffMember retain canonical ownership. Event references do not award PLS,
create assignment/result, satisfy prerequisites, grant specialty or enroll
a Guest/Student. No copied master catalog or staff profile. No payroll,
attendance, ticketing, pricing, publication or payment.

## Platform Foundations Review

### F1 — domain and canonical identity

Server-generated lowercase UUIDv7 WorkshopEvent ID; required title, Center ID,
start/end time instants and at least one MissionDefinition ID. Optional
Specialty ID, capacity (positive safe integer), note, Event Lead StaffMember
ID, Academic Lead StaffMember ID, other StaffMember IDs (multiple), and
Facebook URL. All staff choices use global StaffMember identity, not event
Center membership. Persist nullable scalar IDs and unique relationship rows
for multiselect. A reference is an association, not a domain eligibility or
permission grant. Use canonical services: CenterService.requireActiveCenter,
MissionCatalogService.get, SpecialtyV2CatalogReader.get,
StaffMemberService.getAccessProof; map only authorized minimal IDs/names.
Verify target existence and active eligibility for newly selected references
with owning contracts; retain historical references when a target is
subsequently inactive. No underlying master data writes. Existing adult
Mission eligibility PAP-1575 remains a separate downstream policy, not
inferred from event membership. Specialty selection does not expand missions
or implicitly enforce completion or grant rules.

### F2 — actor, scope and trust

HO: authenticated actual Founder, globally authorized event reads and
mutations, and global lookup of minimal StaffMember ID + approved operational
display name. BO: authenticated Manager with explicit workshop read authority
within current authorized Center; list/detail/history must enforce Center
scope server-side and never allow write. BO event read projects only related
staff names, not unrelated staff listings or private data. TOS, public,
unauthenticated and unsupported role/Center denied. Need exact access
registry keys, boundary policy and provisioning admission before runtime;
no implied grants, no live ACL changes from this spec.

### F3 — lifecycle and time

UTC timestamps, require explicit offset, start strictly before end. Status
SCHEDULED or CANCELLED only. Cancellation retains references and history
and disallows subsequent changes; no hard delete or silent resurrection.
Center changes subject to canonical active Center and HO global scope. Four
audit fields are actual Core provenance, not rendered estimates. No
assumption about attendance, overlap or scheduling availability.

### F4 — mutation safety

Create/update/cancel use actor-bound, operation-bound idempotency and stable
request fingerprint; mismatches conflict. Server-side validation rejects
unknown fields, invalid IDs, duplicates in a relation, invalid ranges/
capacity/URL and unknown references. HTTP/HTTPS URL only, no external fetch
or publishing. CAS expected version with atomic guarded state/relationships/
receipt/audit; replay must not repeat writes, stale writes must not append
audit. No unsafe read-check-write or client trust. Bounded list/pagination
and explicit limits; exact API shape and field bounds follow repository
contracts. MIG-0194 is the exact branch-local additive schema candidate; live application remains gated.

### F5 — audit

Actual audit actor/timestamp, before/after permitted event fields and
relationship IDs, one logical event per successful command; scope history
to event and allowed Center. No PII beyond approved operational display
projection and no credentials/secrets in logs. Failed commands have no
success audit. Four audit fields in Table/Drawer/Detail, canonical verified
human actor label or empty.

### F6 — policy

This primitive does not create new learning, PLS, staff role or commercial
policy. Optional fields and logical cancel confirmed in M1. No public
release. Existing Mission/Staff/Specialty ownership and constraints apply.

### F7 — failure and acceptance

Stable validation/denied/not-found/conflict errors; no cross-Center existence
leak. Tests for create with both leads and multiple other staff, duplicate
names with distinct IDs, global cross-Center staff, readback, update/cancel,
CAS race and replay mismatch, invalid references/time/URL, audit atomicity,
BO Center A/B, stale selection, role/public/TOS denial and no staff directory
exposure. Real isolated D1 migration + mounted transport tests required.
M3 binds approved native FE, no fixtures on runtime; exact-head CI/CD,
actual staged G4/P0 and explicit Founder Gate2. N/A_BY_SOLO_FOUNDER.
