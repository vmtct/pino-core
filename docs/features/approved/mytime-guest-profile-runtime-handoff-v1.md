---
title: MyTime Guest Profile Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: mytime-guest-profile
spec_status: APPROVED
implementation_status: IN_PROGRESS
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: PAP-2144 primitive directive and PAP-2145 #39388
parent_spec: docs/features/approved/mytime-guest-profile.md
---

# MyTime Guest Profile Runtime Handoff v1

## Purpose
Implement PAP-2146 primitive after approved native M1, then PAP-2147 integration. No release authorization.
## Scope
Identity profile create/list/detail/patch and canonical audit history; BO adapter to exactly approved Table/Drawer/Detail. Core partial descriptive state valid; form requires name/gender/phone.
## Non-goals
Visit, status, credentials, enrollment, activity, rewards, delete, transfer, automatic identity merge and Production.
## Dependencies and prerequisites
Existing persons migration0086/PersonIdentityService, Center Identity, Access Control, canonical audit/atomic writer. PAP-1570 MyTime TOS is downstream, not a prerequisite. PAP-1387 migration ordinal discipline and release admission. Registry entry must pass.
## Module and ownership boundary
Core Identity owns Guest profile and atomic Person association; Core Access owns grants; BO private transport calls application functions. Team client never writes SQL or substitutes auth. Parent, Student and Staff contracts unchanged.
## Persistence and migration
New narrow profile table with UUIDv7 PK, unique Person FK, immutable Center FK, nullable descriptive fields, trusted created/updated times/actors and version; durable idempotency receipt. PAP-2157 JIT allocated 0193_mytime_guest_profiles.sql after official applied 0192, PAP-1387 #40058; private candidate, no live apply. Fresh local chain and FK/rollback tests; no direct Staging D1.
## Access and trust boundary
Canonical authenticated BO entitlement plus registered identity.mytime_guest.view/create/edit, GLOBAL/CENTER only, exact selected Center and target scope. Explicit denial for missing/foreign grant, suspended User or wrong surface; no broad grants, raw public route or credentials. Reauthorize replay and history. Register permission contract using established source and separate official ACL admission for staging.
## Lifecycle and time
Current profile only; UTC server time, date-only DOB, versioned update, no state machine/delete/transfer.
## Mutation safety and concurrency
Atomic Person/profile/audit/receipt; validate supplied keys/types, explicit null descriptive optional, no automatic matching/merging by phone; idempotency fingerprint per actor and command, conflict on mismatch; expected version CAS guarded in D1 transaction; test audit rollback and stale race.
## Audit and provenance
Canonical audit identity.mytime_guest_created/updated, actor, target, Center, changed field names, no raw contact values. Read actor/time fields from verified sources; authorized subject-scoped read.
## Policy and configuration implications
INVARIANT identity/scope/audit/version; OPERATIONAL_DECISION descriptive edit; POLICY none; DEPLOYMENT_CONFIG environment and migration.
## Errors and operational failure
Canonical DomainError, correlation ID, deny/fail closed, no sensitive payload logs, no partial mutation.
## Required tests
Synthetic local SQL/foreign keys, idempotent replay/fingerprint conflict, stale/racing edit, partial fields, invalid types, immutable Center/Person, audit rollback, unauthorized/foreign Center/Staff/BO entitlement negatives, source actor metadata/history, actual authenticated staging G4.
## Validation commands
Repository verify:feature-contracts, verify:migrations:portable, typecheck, lint, focused actual persistence and transport tests and full required protected CI; Team native G3/P0 and G4. No weakened gates.
## Rollout and rollback safety
Only guarded current-main merge and official staging migration/release; verify actual 100% serving. No ad hoc live SQL or legacy data patch. Stop on collision/drift; preserve prior compatible consumers.
## Implementation stop conditions
Unknown registry or migration owner, Person relationship ambiguity, unsupported auth, shared writer or release collision; no bypass. Founder acceptance Gate2 after actual staging proof.
## Independent audit
N/A_BY_SOLO_FOUNDER; required automated and technical gates retained.
## Definition of Done
M2 real contract and tests, M3 integrated exact-head serving and authenticated G4 plus Founder Gate2. Close primitive independently of downstream epics.
