---
title: MyTime Workshop Event Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: mytime-workshop-event
spec_status: APPROVED
implementation_status: IN_PROGRESS
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: PAP-2158 / PAP-2161 comment 40069 / PAP-2163
parent_spec: docs/features/approved/mytime-workshop-event.md
---

# MyTime Workshop Event Runtime Handoff v1

## Purpose
Implement the approved event primitive only. Branch-local implementation admission,
not deployment or migration authority. Parent spec prevails. M1 native shell
remains the UI authority; M2 real Core; M3 real Team integration.

## Scope
Event CRUD, logical cancel, canonical lookup, explicit scope read and history.

## Non-goals
No Guest booking/identity duplication, student enrollment, mission assignment,
prerequisite evaluation, PLS settlement, specialty grants, attendance, payroll,
payments, public release, new navigation shell or live ACL grants.

## Dependencies and prerequisites
Center identity, Workforce StaffMember identity/records, learning Mission
catalog, Specialty V2 catalog and Access Control domain contracts.
Use the existing Catalog reader, not the V1 commercial writer. Exact Main
7d67d986 has the HO Founder Specialty transport, canonical catalog.learning.view
authority and MIG-0170. PAP-1493 #24062/#24104 confirms approved catalog work;
PAP-1491 #38420 and PAP-512 #40116 confirm approved HO catalog and actual
authenticated readback. Treat the deployed bounded catalog reader as the
reference supplier, not the wider PROPOSAL_ONLY Specialty unlock feature.
Do not require full student grant/assignment/result acceptance for an event
association, or modify the Specialty registry/owner. Registry dependency metadata lists registered foundational contracts; bounded Mission/Specialty catalog-read authority is documented here without claiming full Specialty readiness.
The reference to MyTime Guest MIG-0193 is a shared release/registry sequencing
dependency, not a Workshop domain dependency. Workshop can exist with zero Guests.
Registry source predecessor is merged in exact Core Main75de231f. Private implementation may proceed; no numbered migration until actual MIG0193 apply and JIT reconciliation.

## Module and ownership boundary
Core Workshop owner stores event and relations only. Reuse owning application
contracts (CenterService.requireActiveCenter, MissionCatalogService.get and
list, SpecialtyV2CatalogReader.get and list, StaffMemberService.getAccessProof).
Compose at application boundary, not across other modules' persistence adapters.
Staff lookup should use Workforce-owned minimal authorized projection; do not
reuse an endpoint that returns private profile data. Proposed endpoint shape
to be reconciled with actual transport/permission registry conventions.

## Canonical model and contracts
Conceptual event response: id, title/name, centerId, startAt, endAt, missionIds,
specialtyId, capacity, note, eventLeadStaffId, academicLeadStaffId,
otherStaffIds, facebookUrl, status, version, createdAt/By, updatedAt/By.
All relation choices are canonical UUIDv7 plus permitted display label,
never keyed by label. Multi selections unique. Staff lead identity can be
outside event Center; no status/role mutation. For existing historical
references retain ID even when inactive; presentation uses verified name
or null. No auto-add of Specialty missions or grant. New targets must pass
the existing owner checks; no inferred adult eligibility beyond association.
Create requires name, Center, offset-aware time range, at least one Mission.
Patch only editable field allowlist and expectedVersion. Cancel is explicit
versioned transition, not mutable status patch or delete.
Draft API vocabulary: HO list/detail/create/update/cancel/history and
reference search; BO list/detail/history read-only scoped to selected Center.
Choose actual private route and command response envelope from current Core
patterns; no public surface.

## Persistence and migration
Proposed Workshop-owned tables: events, event-mission links, event-other-staff
links. Verified canonical identity tables: centers(id), learning_missions(id),
learning_specialties_v2(id), workforce_staff_members(id). Reference these
with ON DELETE RESTRICT; owner application services remain the authority.
Optional
single leads and Specialty on event. Unique relation pair constraints; positive
capacity, valid lifecycle, ordered timestamps and version checks.
Do not duplicate owner fields or create status/time triggers that interfere
with unrelated modules. Index Center + time + ID and reverse relation FKs
as needed. Use canonical audit/receipt facilities; avoid leaking PII.
MIG ordinal unallocated. Verify exact main, all pending PRs, live ledger,
predecessor hash, schema/authority epoch and release guard JIT. No numbered SQL
or shared epoch patch in this draft. Fresh isolated SQLite/Workers D1 validation.

## Access and trust boundary
HO actual Founder global, explicit feature authority for read/manage and
reference lookup; BO actual Manager requires effective team.bo.access and
explicit scoped event read. Server checks selected Center, record scope and
surface per command; BO writes always deny. Deny Staff/TOS/public and missing
scope, no cross-Center existence leak. History and names scoped to permitted
event; no BO global directory. Exact permission keys, surface applicability,
registry/projected catalog and staging provisioning require PAP-9 owner
coordination. No blanket grant or self-assignment.

## Lifecycle and time
SCHEDULED -> CANCELLED only, immutable after cancel; no deletion. Offset-aware
input normalized to UTC and Vietnamese time rendering in Team.
Strict end > start, no assumed overlap or booking rules.

## Mutation safety, idempotency, concurrency
Bound receipt scope to authenticated actor and operation/target; normalize
request before hashing. Same key/same payload replay, changed payload conflict.
On patch/cancel verify current expected version atomically. Commit guarded
event update, relation replacement, receipt and audit together. Test concurrent
same-version writers and competing same-key create; failure leaves no partial
rows or success audit. Use canonical D1 writer/guard patterns; no JS check
substitute for atomic invariants. Validate all references, with appropriate
atomic constraints or guarded owner proof, and fail closed if unsafe.

## Audit and provenance
Actual authenticated actor ID/time in four audit columns and one success
audit event per command, scoped before/after values and relation IDs;
verified operational actor label or null. No private documents, government
ID, DOB, phone, email, or secrets. Read-only BO audit by exact Center.

## Policy and configuration implications
Operational event data, no new Policy Center policy. No role grants or
staff duty/payroll decisions. No implicit adult Mission eligibility.

## Team Surface Decision
HO Founder global CRUD via existing native HO DSA workspace. BO desktop
existing Operations grouped navigation, Table -> Drawer -> Detail
read-only per Center. No TOS nav or footer, no new shell. Overview first,
History last. Founder layout APPROVED PAP-2161 #40069; actual runtime
entry and exact permission applicability still require implementation proof.

## Errors and observability
Stable validation/not-found/denied/conflict/replay conflict/integrity errors,
no raw SQL, private identity or payload logging. Use canonical request context
and correlation. Failed lookup or dependency must not fall back to fixtures.

## Required tests
Unit normalization and unknown fields, invalid UUID/time/URL/capacity,
duplicate relation, optional fields; SQLite FK/check/atomic rollback tests.
Mounted transport: unauth/public/TOS/BO writer denied, BO center isolation,
HO approved create/read/update/cancel/history and global staff lookup;
two staff with same name distinct IDs; Staff ID from different Center accepted
when active. Stale CAS and simultaneous writers, exact/mismatched replay,
one audit/receipt, unauthorized lookups, cancellation immutable, historical
inactive references. BO response must expose no unrelated Staff directory.
M3 native shell functional tests: full create, inline edits, readback/history,
empty/denied/retry/loading, responsive and keyboard; real G4 and scoped P0.

## Validation commands
Current repository feature contracts, migration portability, boundaries,
lint, typecheck, focused native SQLite and mounted Workers/D1 tests, exact-head
protected CI; exact Team CI/CD and actual staging evidence at integration.

## Release risk classification
Fail closed to Class C until canonical policy classification, because schema,
auth and transport change. Staging only, no production authority.

## Rollout and rollback safety
Additive migration subject to JIT numbered predecessor and guarded release,
no legacy data remediation, no live mutation in this draft. Verify actual
staging serving and audit/readback. Rollback uses canonical release policy;
never delete newly stored event history to achieve rollback.

## Implementation stop conditions
Competing actual writer on relevant shared resource, feature not registered and ready,
unverified source/current main, unsafe
reference atomicity, unverified permission applicability, or conflicting
live release. No change to shared resources when another writer acquired.

## Definition of Done
M2 real Core model/transport tests and exact CI/CD; M3 native approved UI
connected to real APIs with role/Center evidence, real audit/history and
no fixture, mandatory technical gates, Founder Gate2. No unresolved P0/P1.

## Independent audit
Fresh spec/code/migrations/tests scope review before release, independent human
code review N/A_BY_SOLO_FOUNDER under current SOP; retain mandatory executable
checks. No claim of completed runtime, migration, audit or deployment in this handoff.
