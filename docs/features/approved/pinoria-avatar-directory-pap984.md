---
title: Pinoria Avatar directory — PAP-984 Phase 1
feature_id: pinoria-wardrobe-loadout
feature_code: PNR-WARD
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/pinoria-wardrobe-loadout.md
---

# Phase 1 authority and fence

Founder execution assignment on 2026-10-25: [PAP-984](https://vmtct97.atlassian.net/browse/PAP-984),
under [PAP-982](https://vmtct97.atlassian.net/browse/PAP-982). This supplement authorizes only
the migration-free Core directory read projection. It does not resume PAP-472.
PAP-980 supersedes stale reviewer-only Codex restrictions; PAP-184/512/507 still apply.
The builder stops at PR, exact-head green CI and DEV_HANDOFF_READY; FC1 owns downstream admission.

Read-only overlap audit: Core #1527 at `2a3cc91ebcfb0b73e68c36ba8763f1b290a9b350`
starts from existing ACTIVE Selfs and cannot include all missing-Self subjects. Team #551 at
`1996feae72e0170233bd35d66aae4e4e7a6eca33` uses subject cards and a separate drawer.
Neither implementation is copied, edited or rerun. Their Personal Ward mutations and Self-owned
inventory are separate. The old `0103_pinoria_personal_ward_v1.sql` conflicts with main's
`0103_workforce_availability_registration_control.sql`: BLOCKED/SEPARATE, not copied or renumbered.
No schema changes, remote D1 access, deploy, merge, Team changes or browser E2E.

## Platform Foundations Review

F1 — Identity and authority: Core application orchestration composes Workforce StaffMember,
Identity StudentProfile, immutable Person links and Pinoria Self/Character/loadout tables.
This is an explicit cross-domain read composition in `src/app`, not a second avatar domain.
Base set is every Staff and Learner, including inactive/archived records; identity is
Person → PinoriaSelf → Character. UNION before optional joins; group only by Person ID.
Unlinked subjects use STAFF/LEARNER typed keys. No name/email matching or auto-provisioning.
Distinct Person IDs always remain distinct, including identical names.

F2 — Trust and ACL: existing private BO service binding only. Require current active principal,
GLOBAL `team.bo.access` and dedicated GLOBAL `pinoria.avatar.directory.view`, before and after
the query. Generic Staff/Student/Ward catalog permissions do not grant directory access.
The dedicated permission intentionally authorizes only the listed display-safe fields across
both populations. Do not add an HTTP/public/TOS alias. Runtime requests never sync permission
identities. Founder uses existing protected full-access semantics; custom roles need separately
governed registry provisioning and explicit grant before use. This PR performs neither remotely.

Phase 1 is GLOBAL-only, consistently with existing global Student metadata read contracts.
Neither Staff nor Student supplies total canonical Center ownership for all missing-Self records.
An enrollment, recent Visit, Staff job title, caller-supplied `resource`, or a linked other role
is not ownership of a Person's global avatar. CENTER/PATH/RUNNING_CLASS-only actors return 403,
including GLOBAL Avatar permission combined with scoped BO entry. No positive Center directory
support is claimed. Future scoped positive reads require a separately admitted canonical scope
contract; no migration or invented relationship is introduced to simulate one.
The Core binding selects one PINO tenant/environment DB, not a caller tenant selector. Unknown
tenant/actor/scope input fields fail 400. Cursors bind actor, environment and every filter.
No salaries, birth data, contacts, inventory counts, raw config/assets or other role/private data.

F3 — Lifecycle/time: show current states without side effects. Aggregate `subjectStatus` is MIXED
when dual roles disagree; `subjectStatuses` preserves each status. Self ARCHIVED takes precedence
over Character readiness. Pagination orders immutable typed rowKey BINARY ascending, not mutable
display names. No offset or client-side collection filtering. Each query fetches at most limit+1.
Traversal is eventually consistent, not a historical snapshot: a newly linked identity changes
its typed key and may move during traversal; clients restart after provisioning/link changes.

F4 — Mutation/concurrency: read-only; no ceremonies, provisioning, registry sync, audit or writes.
Existing DB constraints own 1:1 mappings. Detect mismatched Character/learner/Self/loadout links
as 409 rather than selecting a fallback. Recheck current principal and grants before disclosure.

F5 — Audit/provenance: reads do not emit domain events. Fields come from canonical rows only.
`equippedCount` counts actual slot rows iff a loadout header exists; absent loadout means null,
an existing empty loadout means 0. This is not owned-inventory count. No preview field is returned
in Phase 1, so no unverified renderer/asset projection is implied.

F6 — Policy/config: identity, dedup and deny-by-default are invariants. Limit default 25/max 100
is an API bound. Existing environment DB binding and cursor encryption secret are deployment
config, not business policy. No new policy or secret required; reuse STAFF_PASSWORD_PEPPER with
domain-separated AES-GCM key derivation. Missing secret fails when pagination needs a cursor.

F7 — Errors: 400 invalid fields/bounds/filter/cursor or caller resource; 403 missing/scoped grants;
404 unknown route/target or non-GET; 409 canonical identity inconsistency. Query failures propagate
to existing BO 500 envelope; never fabricate an empty success. No detail endpoint is added.

## Private Core API contract

`executeBoAccess*({method: "GET", path: "pinoria/avatars", body: query}, authenticatedIdentity)`.
Following current private BO conventions, query parameters are carried in `body` of the service
request, not an HTTP GET body. Later Team BFF `/api/bo/pinoria/avatars` must translate URL params
to this object and must preserve server authentication. It is outside this ticket.

Query: `{limit?: number, cursor?: string|null, q?: string, subjectType?: ALL|STAFF|LEARNER,
avatarStatus?: ALL|IDENTITY_UNLINKED|SELF_MISSING|SELF_ARCHIVED|CHARACTER_MISSING|READY,
subjectStatus?: ALL|ACTIVE|INACTIVE|ARCHIVED|MIXED}`. Unknown keys rejected. q <=120 chars,
trimmed literal substring of the disclosed displayName, with SQLite-compatible ASCII case folding.
Non-ASCII case is preserved: exact Unicode names work; full Unicode-insensitive search is not claimed.
Staff label wins for dual roles. Subject filters are applied after dedup so both badges remain.
Cursors are opaque AES-GCM tokens, expire in 15 minutes and cannot be moved between actors,
environments or filters. Page size may change. Malformed/tampered/expired cursor returns 400.

Response envelope: `{data: {items: AvatarDirectoryItem[], nextCursor: string|null}}` plus existing
requestId. Types are exported from `src/app/pinoria-avatar-directory-read-service.ts`.

Example item (illustrative IDs only, not a claim of live records):

```json
{
  "rowKey": "PERSON:019a1a00-0000-7000-8000-000000000001",
  "personId": "019a1a00-0000-7000-8000-000000000001",
  "pinoriaSelfId": null,
  "selfStatus": null,
  "characterId": null,
  "displayName": "Example dual-role person",
  "subjectTypes": ["STAFF", "LEARNER"],
  "staffMemberId": "019a1a00-0000-7000-8000-000000000002",
  "studentProfileId": "019a1a00-0000-7000-8000-000000000003",
  "subjectStatus": "MIXED",
  "subjectStatuses": {"staff": "INACTIVE", "learner": "ACTIVE"},
  "avatarStatus": "SELF_MISSING",
  "loadoutVersion": null,
  "equippedCount": null
}
```

## Verification and downstream handoff

Local D1 fixtures use actual repository migrations, not the paused 0103 migration. Cover Staff,
Learner, dual role, same names/distinct IDs, every readiness state, lifecycle/filter/keyset,
real slot counts, permission/scope/principal denial, cursor tampering/expiry/actor/environment,
DB error/409, privacy and no writes. Run targeted suites, lint/typecheck, feature contracts,
module boundaries, local preflight and required GitHub CI on exact candidate. Local fixtures
are not staging/production acceptance. Record INDIE_WAIVED_BY_FOUNDER under live PAP-507.

Integration touchpoint is one import and one dispatcher in `bo-transport.ts`, plus one scoped
permission definition; FC1 owns final shared-main freshness reconciliation. Rollback is revert
this additive PR before/after any separately authorized merge; no data rollback is needed.
Later detail/preview, Self-owned inventory, equip/accessories and BO V2.5 adapter are separate.
