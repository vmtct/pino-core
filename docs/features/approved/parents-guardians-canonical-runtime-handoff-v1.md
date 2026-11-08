---
title: Parents & Guardians Canonical Core Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: parents-guardians-canonical
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: PAP-739/PAP-742 Founder current-only approval; PAP-1384/PAP-1652 dependency reconciliation 2026-11-07
parent_spec: docs/features/approved/parents-guardians-canonical.md
---

# Parents & Guardians Canonical Core Runtime Handoff v1

## Purpose
Implement the already-approved current-only Parent/Guardian identity contracts under PAP-1384 without inventing historical Guardian states or duplicating identity writers. This handoff is subordinate to `parents-guardians-canonical.md` and grants no release/Founder Gate acceptance. It is especially the source of truth for PAP-1548 and the PAP-1552 current-only cutover request (MIG-TBD; no ordinal booked). PAP-1549 may resume Contact Manage/Reveal only against the matching post-cutover current-link contract.

## Scope
- PAP-1548: current-only Guardian link/unlink, current-record uniqueness, version/CAS, durable replay, atomic redacted audit, immediate scoped Parent Portal deny-after-unlink.
- PAP-1552: MIG-TBD, ordinal and SQL filename unallocated until the entire current-only schema and consumer cutover are implementation-ready; 0170 was the last verified Staging ledger head on 08/11/2026 and must be refreshed when allocating; it is not an exclusive booking.
- PAP-1549: current Contact Add/Retire/Reveal, separate Center-only permissions and OTP login recovery safety, removing temporal Guardian predicates during coordinated rollout.
- PAP-1304 Parent Create is an existing upstream source-owned contract; PAP-1593 separately owns truthful Created/Modified actor/timestamp read projection. PAP-1550/1551 consume Core over official BO transport; do not copy business rules.
- Do not implement BO S3–S6 until sequential Founder approval; source/backend implementation and local safety testing are distinct from a staging UI gate.

## Non-goals
No archived/ENDED Guardian rows, effective-dated/scheduled Guardian history, primary-guardian designation, new shadow history table, Parent/Student generic delete/merge, cross-Center fallback, unverified Contact Reveal, new role grants, Student/Piner duplicate writers, direct BO SQL, legacy-staging compatibility patch, or Production promotion.

## Dependencies and prerequisites
- Live Core Access, Center Identity, Student Identity, Parent Create contracts and the approved PAP-739/PAP-742 current-only decisions.
- Registration of SCH-PARENTS-GUARDIANS featureId parents-guardians-canonical and this source-owned spec/handoff via PAP-1652. Domain SCHOOL / operator prefix SCH are explicitly supported by registry validator.
- PAP-1552 owns the Guardian current-only schema requirement (MIG-TBD), not a numbered slot. Just before authoring SQL, claim the next available ordinal through PAP-1387 after fresh Core main, open PR, epoch and official D1 ledger collision checks.
- PAP-1548 inventory guard covers 16 current direct runtime consumers (four writers) and PAP-1549 adds the 17th planned Contact SQL consumer. Also reconcile original 0021 Guardian overlap/primary/delete triggers and surviving Toppi 0044, Walk-in 0156, Bill Draft 0166 and billing 0167 trigger contracts (including superseded originals) before merge.
- Source owners must verify current main, exact PR heads, active writers and existing reservations. One safe shared-main state is required; a green inventory-only PR does not prove migration readiness.

## Module and ownership boundary
- Core `src/modules/identity` owns Parent/Contact/Guardian semantics; Core Access owns effective permission registry/authorization; `src/transport/bo` only routes authenticated requests to core services.
- `guardian-relationship-service.ts` is the canonical single writer, not Student Epic/Intake replica. Student Intake, Billing, Membership, Piner, Toppi, Open Studio and Participation remain consumers with their own domain decisions.
- Parent Portal must query current link authorization, not cached unrevoked access; Billing/payer and Toppi guards must use only proved current association facts.

## Canonical model and contracts
- Current `guardian_relationships` record: ID, ParentUser FK, StudentProfile FK, relationship type (PARENT|GUARDIAN|OTHER), createdAt, optional updatedAt only for approved correction, version, unique current Parent+Student pair. No temporal, ENDED, primary or scheduled fields.
- Link command: validated Parent and Student IDs, relationship type, selected Center, reason, idempotency key/fingerprint and server actor; return committed link ID/version with readback. Same replay returns stored result, conflicting intent or duplicate yields 409.
- Unlink command: validated existing link ID/version, actor, selected Center, reason and replay evidence; atomically remove the current record, write full redacted before-state event and receipt. Lost/missing authorization and last-Guardian hard access hazards fail closed. Unlinked Parent Portal cannot continue to read that Student.
- Contact current-only Add/Retire obeys verified recovery method and OTP session revocation; separate Reveal reads raw value only after distinct explicit grant, Center + current-link proof and redacted audit.

## Persistence and migration
- PAP-1552 owns the eventual just-in-time numbered current-only SQL migration after PAP-1387 allocation; never presume former 0171 is reserved. Use official Wrangler/D1 local synthetic migration chain, including representative permitted fixtures and FK checks. Do not modify historical migration SQL or create a parallel authoritative table.
- Cutover schema, original 0021 interval/primary/delete guards and 0044/0156/0166/0167 external triggers, all 16 existing + planned Contact consumer SQL, domain types, transport payloads and test fixtures in one coordinated release boundary. Remove old columns only when no consumer depends on them.
- Staging is disposable isolated preview. No mandatory live Staging export or legacy-row reconciliation just for compatibility; only sanctioned scoped reset if separately authorized, not direct ad hoc D1 mutation. Production real-data migration/backup/provenance remain manual separate decisions.
- Do not deploy old temporal Guardian Contact Add/Retire while the new current-only schema is live; do not merge the numbered current-only migration without compatible consumers/triggers.

## Access and trust boundary
- BO access requires authenticated identity, actual effective `team.bo.access`, then separate Parent/Guardian/Contact feature permission and exact selected Center with resource eligibility.
- Core must source-register narrow BO CENTER-only Guardian Link/Unlink and Contact Manage keys with matching applicability under PAP-1548/1549; no broad `student.profile.manage` substitute, no automatic role grants.
- Parent Create uses existing `identity.parent.create`, Parent Directory `identity.parent_directory.view`, Contact Reveal `identity.parent_contact.reveal` (a proposed new key in Contacts draft, not presumed deployed). Distinct Contact Manage must be registered, not guessed via client flags.
- Recheck current Center/Student/Guardian eligibility in write-time atomic D1. Anonymous/disabled/foreign/withdrawn scope: 401/403/404; stale/duplicate/replay collision: 409. No success audit for denied commands. Default list and detail contact values always masked.
- Do not share login secrets with any worker or tool, reuse identity on Chrome port labels, or attempt forbidden synthetic Manager login through alternate transport. Only lawful authenticated E2E evidence counts.

## Lifecycle and time
Guardian has only present/absent current link. Unlink is not a status transition to ENDED, and audit timestamp is event provenance, not a new effective interval. Server timestamps and version are canonical. Local VN UI `DD/MM/YYYY · HH:mm` display is separate from source instants. Parent and contact lifecycles remain Core-owned.

## Mutation safety, idempotency, and concurrency
Core D1 batch must atomically condition on current Parent/Student/Center eligibility and expected version, uniqueness of current link, append required audit and persist receipt. Any failed predicate rolls back all changes; same matching request replays from receipt. Prevent stale positive UI, partial audit, double active link, cross-Center link, orphaned Intake Student, or active Portal access after unlink. Test race by changing current link/Center between preflight and transaction. Contact Retire must preserve another verified recovery method, cancel OTP challenges and revoke issued sessions from the retired contact only, without accidentally revoking unrelated auth methods.

## Audit and provenance
Guardian LINKED/UNLINKED event records exact stable IDs, actor and actor_type, reason, server time and redacted before/after; absence of old creation provenance remains explicit. Contact Add/Retire/Reveal events redact phone/email. Read-only four default record metadata fields must be derived from trustworthy source actor events per PAP-1593; never infer from login nickname/last viewer.

## Policy and configuration implications
INVARIANT: current-only link, access, audit, uniqueness and redaction. OPERATIONAL_DECISION: authorized link/unlink reason and relationship type. POLICY: none newly exposed to Founder Policy Center. DEPLOYMENT_CONFIG: environment, migration ordinal, worker SHA and release control-plane. No universal override hierarchy.

## Team Surface Decision
```yaml
surface: BO
primary_device: DESKTOP
tos:
  app_family: NONE
  entry_context: null
  footer_items: []
  theme: null
  primary_action: null
  capture_requirements: null
bo:
  sidebar_group: SCHOOL
  subnavigation: Parents & Guardians
  primary_layout: TABLE
shared:
  permission_context: Core Access effective Center and resource scope
  cross_domain_links: Student current relation, Parent contacts, audit
founder_layout_review: APPROVED
```
This inherits the approved full i5 prototype, existing BO School slot and Dsa Table/Drawer/Detail; it does not authorize a new navigation architecture or S3–S6 UI.

## Errors and observability
Return honest 400/401/403/404/409 with minimal redacted caller-visible reason and private correlation ID. No partial success if D1 batch fails; no raw PII, tokens, passwords or actor secrets in log/audit. Scoped readback must agree with actual version/link set. Derived Toppi/Billing/portal states cannot be silently forged.

## Required tests
- Fresh ordered migrations + synthetic representative D1 chain, foreign_key_check, overlapping-unique/invalid-link triggers, replay receipt, rollback on audit failure.
- Guardian concurrent link, duplicate 409, stale expectedVersion, replay stable ID and fingerprint conflict, unlink idempotency, last-Guardian hard access safety, post-unlink Parent Portal 403/404.
- Current Parent Directory/Detail, Intake create/readback/void, Billing payer, Toppi eligibility/name, Membership, Open Studio, Walk-in, Specialty, Participation and Piner consumers, with 16+1 exhaustive inventory guard.
- Unauthorized 401/403, cross-Center, revoked permission, forged Center, unlinked standalone Parent, no raw PII in denied errors or default contacts, Contact Add/Retire/Reveal audit and OTP session revocation.
- Test feature registry and handoff validators; authenticated Staging BO E2E under a legitimate Manager principal is separate and remains NOT_RUN until lawful operator access exists.

## Validation commands
`npm run features:index` (generated index), `node scripts/verify-feature-contracts.mjs`, `node scripts/verify-foundation-reviews.mjs`, `npm run verify:feature-contracts`, `npm run verify:migrations:portable`, `npm run verify`, `git diff --check`; run targeted Guardian/Contacts/Access/consumer tests and isolated Wrangler/D1 migration rehearsal, then exact-head GitHub PR CI.

## Release risk classification
Class C: cross-domain identity/authorization and D1 schema/trigger cutover. No automatic Production approval. Keep the unallocated Guardian MIG-TBD and Contacts draft until coordinated source, exact protected CI, guarded Staging CD and authenticated E2E, with a separately authorized Production plan including real-data provenance.

## Rollout and rollback safety
Sequence: PAP-1652 feature contract source registration → PAP-1548+PAP-1552 coherent just-in-time numbered current-only migration and all 16 existing consumer writer/read cutovers → PAP-1549 Contact guard conversion (planned 17th consumer) and gated transport → local synthetic D1 rehearsal/CI → authorized merge/main CI/guarded Staging release → Core serving SHA/D1 ledger/readback → authenticated BO/portal negatives → separate S2 Founder acceptance. Rollback is only through an authorized migration/data recovery plan; do not pretend reversing a current-only schema is trivial.

## Implementation stop conditions
Stop the affected operation if feature registry is missing/not validated, another writer owns conflicting paths, the implementation-time migration ordinal claim conflicts with Core main, open PRs, epochs or official D1 ledger, any old-schema consumer/trigger remains, crucial hard invariant is ambiguous, permission/scope is not source-owned, a local tool operation receives safety refusal or trusted exact-head CI fails. Isolate the blocker rather than grant a bypass, patch disposable staging legacy data or reinterpret a visual smoke as G4 PASS.

## Definition of Done
This handoff itself is complete once feature registry/spec/7-foundations and generated INDEX validate under PAP-1652 with an evidence-backed PR. Runtime current-only completion requires PAP-1548/PAP-1552 coherent schema/consumer cutover, PAP-1549 compatibility, focused security/regression tests, exact-head CI and stage evidence. A docs PR passing CI is **not** Guardian implementation, Staging readiness, Founder S2 approval or Production delivery.

## Independent audit
No independent GitHub reviewer is required under PAP-184/PAP-1051 current SOP. Optional static audit is evidence, never a separate approval gate. Keep exact diff, protected CI and required authorization checks.
