---
title: HO and Center Administration M02B M02C Handoff Candidate
document_type: DESIGN_HANDOFF_CANDIDATE
feature_id: ho-center-administration
spec_status: PROPOSED
implementation_status: NOT_STARTED
handoff_status: NOT_READY
canonical_repo: pino-core
authority: PAP-1000 proposal only; explicit contract admission required before PAP-1001 or PAP-1002
---

# M02B / M02C handoff candidate

This is a concrete review contract, not an IMPLEMENTATION_HANDOFF or runtime authorization. All API names and new permission/event names below are proposed. Examples show private logical service requests, not deployed HTTP endpoints. Placeholder IDs stand for validated Core UUIDv7 values. Neither clients nor request bodies can supply trusted caller identity/surface. App-specific wire paths/DTOs are a separate admitted handoff decision.

## M02B — PAP-1001, Access owner

After admission, implement the approved applicability v2 representation, explicit HO entry + feature checks and verified BO context using existing canonical User/Role/Scope/Center contracts. Inventory kernel, repository Founder expansion, seed/sync, database constraints, registry revision, private caller binding, projections and adapters before edits. Keep old BOTH exactly TOS+BO. Do not widen any BO grant or make a new endpoint on public fetch.

Proposed BO context query through an authenticated BO app server:

```json
{"operation":"resolveBoContext","selectedCenterId":"<center-A>","requestedPermission":"student.profile.view"}
```

The trusted envelope supplies verified User and BO surface. The server validates selection and returns only authorized choices:

```json
{"surface":"BO","actingCenterId":"<center-A>","center":{"id":"<center-A>","displayName":"House A","timeZone":"Asia/Ho_Chi_Minh"},"authorizedCenters":[{"id":"<center-A>","displayName":"House A"}],"authorizationRevision":"<opaque-current-revision>"}
```

Zero choices denies with 403 and no Center metadata. Multiple choices with no selection returns `selectionRequired: true`, `actingCenterId: null` and only bounded authorized choices; no domain operation runs. One choice may resolve server-side. Revision/context are invalidation hints, never signed grants that replace fresh authorization. Caller cannot invent requestedPermission to gain a different route's capability: the server operation maps to a registered action independently.

```json
{"operation":"listBoStudents","selectedCenterId":"<center-A>","query":"An","limit":25,"cursor":null}
```

```json
{"surface":"BO","actingCenterId":"<center-A>","items":[{"id":"<student-1>","displayName":"An"}],"page":{"nextCursor":null,"authorizedCount":1}}
```

Only admitted Center-related students appear; count/search/relation labels use identical constraints. Limit is bounded by the eventual owner API (proposed 1–100); cursors are opaque, authenticated/bound to actor, surface, selected Center, query and authorization revision. No global totals. A forged Center selection returns 403; a detail ID outside the authorized projection returns 404 with exactly the same shape as an absent ID:

```json
{"error":{"code":"RESOURCE_NOT_FOUND","message":"Resource was not found","requestId":"<correlation>"}}
```

This is a proposed envelope; final implementation must map to existing structured errors, not add a parallel error framework. Invalid session is 401; missing/wrong-surface grant is 403; authorized stale writes use 409. No domain resource payload on failure.

HO uses a distinct trusted HO invocation, not a BO request with an unrestricted Center:

```json
{"operation":"readHoNetwork","filter":{"centerStatus":"active"},"limit":25}
```

```json
{"surface":"HO","scope":"GLOBAL","items":[{"id":"<center-A>","displayName":"House A","status":"active","timeZone":"Asia/Ho_Chi_Minh"}],"nextCursor":null}
```

Requires proposed `team.ho.access` AND `ho.network.view`, both GLOBAL. No staff salary/contact/CCCD/bank fields or unapproved cross-Center aggregates. Future policy write example:

```json
{"operation":"publishHoPolicy","policyId":"<policy-1>","expectedVersion":3,"idempotencyKey":"<request-1>","effectiveFrom":"2026-12-01T00:00:00Z","reason":"Approved operating change","payload":{"<owner-defined-field>":"<validated-value>"}}
```

```json
{"policyId":"<policy-1>","version":4,"status":"<owner-defined-published-state>","effectiveFrom":"2026-12-01T00:00:00Z","receiptId":"<receipt-1>"}
```

Requires HO entry, proposed `ho.policy.manage @ GLOBAL`, and the explicitly amended owning domain permission (for Workforce, existing GLOBAL-only `workforce.policy.manage` must be explicitly made applicable or replaced under approval). A read-only HO actor, BO actor, or CENTER policy grant cannot publish. Payload, target, version lifecycle and effective-time resolution stay with the existing domain/Policy Center; this placeholder is not a newly approved payload or publication API. State, immutable version, receipt and audit must commit atomically. Same key/different payload conflicts; same receipt under revoked access must not expose data or repeat effects.

Required M02B tests: every row in the matrix below, version 1 round-trip equivalence for every existing permission, malformed/unknown applicability rejection, public/private boundary, supported authentication providers versus HO assurance, fresh grant revocation, cache/cursor invalidation and last-Founder recovery under concurrent changes. Do not run browser/integrated E2E before Production ship; use targeted unit/private-contract/security tests.

### M02B host and environment acceptance

- Production HO canonical origin: `https://ho.pinohouse.art`.
- Staging HO canonical origin: `https://ho.staging.pinohouse.art`.
- Configure exact-host auth callback/redirect allowlists, CSRF/CORS checks, separate session cookies and environment-specific secrets; forbid cookie/callback crossover. Never infer BO rights from a HO host or vice versa.
- Verify negative cases: staging cookie rejected on Production; Production credential rejected on staging; wrong host and unregistered callback denied; no cross-environment shared cache. DNS/Worker routing and actual hostname activation require a separate authorized deployment, not M02A/M02B docs approval.

## M02C — PAP-1002, domain owners with Access integration

First publish the M01 owner matrix and exact resource inventory: owning module, global/Center/shared/edge classification, effective lifecycle, permitted reads/writes/field projection and canonical context resolver. Include Student→Subscription→Enrollment→RunningClass→Center, existing Open Studio member/Path Center assignments, StaffShiftAssignment/shift role and Person links. Consume owners through application contracts, no foreign persistence coupling.

Reuse enrollment and dated shift edges for their real purposes. Existing Open Studio overlap guards allow one effective Center per member or member+Path key; simultaneous multi-site affiliation is not authorized by those tables. Decide separately whether each domain needs an effective membership projection or a new affiliation edge; do not change those guards, automatically grant access, duplicate Students/Staff or add Center fields to global master records.

Proposed projection query (not a new universal membership store):

```json
{"operation":"readCenterRelations","selectedCenterId":"<center-A>","subject":{"type":"student","id":"<student-1>"},"at":"2026-11-01T00:00:00Z"}
```

```json
{"subject":{"type":"student","id":"<student-1>"},"centerId":"<center-A>","relations":[{"kind":"ENROLLMENT","id":"<enrollment-1>","runningClassId":"<class-A>","effectiveFromLocalDate":"2026-11-01","effectiveUntilExclusiveLocalDate":null}],"projectionVersion":"<owner-version>"}
```

Only authorized edges/fields return; enrollment local dates remain local dates in Center timezone, not silently coerced to midnight UTC. A historical `at` does not resurrect revoked User access; current authorization gates the historical projection. Staff projection uses real dated assignments, and never manufactures a User link. An affiliation read or membership alone grants no BO/HO entitlement.

For an owner-approved new affiliation only, the eventual command must carry subject ID, target Center, effective half-open start/end, reason, expectedVersion and idempotencyKey. The response must preserve the same global subject ID, exact edge ID/version, period and atomic audit receipt. Transfer ends/creates edges atomically under an approved overlap policy; concurrent duplicate/overlapping transfers conflict. No generic affiliation command is authorized until entity owner, permission, overlap rules, timestamps and lifecycle are accepted. M02C may instead prove that existing domain projections meet requirements and need no schema.

Schema plan required before any migration code is admitted:

1. List exact new/changed tables, columns, constraints, FK/delete rules and query/index plans after owner decisions; do not reserve or run a migration number in M02A. Inventory live ledger separately at the authorized execution boundary, without assuming no business data.
2. Prefer additive versioned representation/edges and preserve old readers during admission. Proposed new affiliation uniqueness/overlap guards must protect the approved subject/Center/time key transactionally; indexes must support Center+subject+effective-time queries and match approved multiplicity. Retain all existing identities and historical rows.
3. Identify whether applicability v2 requires a new column/table because current SQL CHECK constraints only allow v1. Reconcile sync order and registry fingerprint/contract epoch with M02B. A data conversion must produce exactly equal legacy TOS/BO decisions and zero new HO grants except individually approved grants, with before/after counts/digests and rollback compatibility proof.
4. Use disposable local fixtures for migration portability, FK integrity, idempotency, concurrent transfer/revoke, old/new readers and audit rollback. No branch migration on shared staging or Production under these tasks. No reset, backfill by guess, ledger rewrite, secret mutation or outbound.
5. Shared staging requires a separately authorized exact-SHA migration job, writer lease, ledger/hash/FK readback, backup/restore proof, pinned prior app version and approved manifest. Keep BO→TV→TOS→Staff sequencing. Production infra/auth/migration ledger/secrets remain protected regardless of presumed data emptiness.

Rollback: M02A is docs-only and can be reverted as a documentation change. Future app rollback must deny HO when old readers cannot understand v2, without broadening BO/BOTH; retain the verified legacy Founder recovery path until replacement is proven. Prefer forward repair of additive schema and preservation of audit/history. Do not restore the whole shared DB or drop edges under active writes; a destructive restore needs separate authority, exclusive writer protection and intervening-write analysis. Stop admission on unknown ledger/hash, unresolved owner/recovery, v1 decision differences, auth widening or missing atomicity proof.

## Security acceptance matrix for M02B/C

Fixtures: active Centers A/B, inactive Center C, globally stable Student S and StaffMember W, active BO-only User U with no staff link, distinct read-only HO actor H, separate protected Founder F. Give U entry+feature CENTER:A and explicitly test mixed-scope grants. Each row is a required future executable assertion, **not a PASS claim from M02A**.

| Case | Expected assertion | Owner |
| --- | --- | --- |
| U lists/searches/counts/exports A while B has matching records | Only A rows, authorized count and snippets; no B metadata, global totals or export leaks | B+C |
| U requests B detail/read/write by known ID | Uniform 404 for hidden detail; action denies with no state/audit-success effects | B+C |
| Forged Center in URL/header/body or conflicting trusted context | 403; cannot override selected A or caller surface | B |
| Selection C inactive, missing selection or unknown/unassigned Center | Inactive/unauthorized denies; missing ambiguous selection returns only authorized choices, no data operation | B |
| Revoke role/entry grant or suspend User after context resolution | Next request/page/export/result download denies; stale cache/context cannot grant access | B |
| Revoke grant/deactivate Center concurrently with write | Commit-time serialization permits no write after effective revocation; rollback leaves state/audit/receipt consistent | B+C |
| Cross-record relation: A record points to B class/staff/Student edge | Deny even if first endpoint is visible; no linked labels or counts leak | C |
| Entry @ A with feature @ B, or PATH/class in B while selected A | Deny on intersection/context mismatch; no scope inheritance | B+C |
| BO GLOBAL grants / BOTH permission presented to HO | 403; GLOBAL alone, legacy BO author keys and BOTH never authorize HO | B |
| HO entry without feature / read without policy write / CENTER HO grant | 403 for protected action; no policy mutation | B |
| HO GLOBAL network read and separately authorized policy publication | Minimal approved projection; explicit owner validation, immutable version and atomic provenance on write | B+C |
| v1 TOS, BO, BOTH conversion for every existing key | Exactly same old TOS/BO truth table; BOTH false on HO; unknown/empty/mixed version denied | B |
| New HO key registration with Founder expansion | Only explicitly approved Founder HO treatment; generic GLOBAL non-Founder still denies | B |
| Founder lacks staff link; real staff later linked/inactivated | BO and approved HO/recovery remain valid; TOS denies until normal real active Staff+grant conditions pass | B |
| Last Founder suspend/revoke/credential removal, including concurrent attempts | Cannot destroy final usable recovery path; no hidden breakglass | B |
| U BO-only, no StaffMember | BO A allowed with proper grants, TOS denied; no employment identity fabricated | B |
| Center switch A→B with old requests/cache/cursors/detail/export | Old responses discarded, selections cleared, bound cursors rejected; new requests reauthorized | B+C |
| Student/Staff operates/transfers across sites | Global identity unchanged; domain effective intervals/history preserved; no role grant inferred | C |
| Salary/PII in detail/search/count/export/relation/history | Field permissions enforced on server; H network read alone yields none of these private fields | B+C |
| PIN/support/BO session forged as HO; anonymous/public private call | 401 for invalid credential, 403 for valid wrong assurance/surface; no public private transport | B |
| Audit persistence or context resolver unavailable | Required sensitive read/write fails closed; no partial payload/state or unaudited recovery | B+C |
| Retry with same key, changed payload, changed actor/Center or revoked access | Exact authorized replay only; conflicts/denials cannot repeat effects or disclose old response | B+C |

## Admission and handoff checklist

Contract admission must name approver, Jira decision, exact spec/ADR revision, M01 owner matrix, Founder entitlement/recovery and auth assurance decision, per-key HO cutover mapping, field projections, actual private API/error/cursor design, affiliation lifecycle and schema choice. Then update canonical approved authority and registry readiness honestly, with separate registered READY_FOR_IMPLEMENTATION handoffs for each admitted runtime slice. PAP-1001/PAP-1002 must remain gated until then; M02A PR does not advance either task.

Each implementation handoff must pin repo/worktree/branch/base/head, one writer, dependencies, targeted ACL/contract/migration checks, required exact-head CI, PAP-507 waiver receipt, rollback and known blockers. Stop at DEV_HANDOFF_READY; FC1 owns downstream merge/staging under live allocation. No deploy, browser/integrated E2E, customer send, Production operation or 29-adapter rollout is included.
