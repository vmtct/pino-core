---
title: Parents & Guardians — Canonical Identity, Contacts and Current Links
document_type: FEATURE_SPEC
feature_id: parents-guardians-canonical
feature_kind: PRODUCT_CAPABILITY
feature_code: SCH-PARENTS-GUARDIANS
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved PAP-739 greenfield current-only scope; PAP-1384 prototype/S0/S1; PAP-1652 dependency approval 2026-11-07
surfaces: pino-core, pino-team-os
related_adrs: PAP-742
code_modules: src/modules/identity, src/transport/bo
---

# Parents & Guardians — Canonical Identity, Contacts and Current Links

## Scope classification
This SCHOOL `PRODUCT_CAPABILITY` owns Parent identity, Parent contact governance and the current Parent–Student Guardian relationship inside **Core Identity**. It is not the BO shell, Student profile owner, Membership authority, Access kernel or a replacement for the approved Student Intake. BO School is a consumer and must reuse actual PINO Design System / shared Table–Drawer–Detail renderer. The Founder-approved *current i5* prototype `http://192.168.1.6:8800/bo#parents` is the UI composition authority, not an older frozen i3 HTML mock. The registration of this feature is governance-only (PAP-1652); implementation owners are PAP-1304, PAP-1548, PAP-1549 and PAP-1593, integration PAP-1551.

## Intent
Provide one stable Parent record, separately governed contact identifiers and truthful currently linked Students. An authorized BO operator can create a standalone Parent without a Center field, link/unlink a Student only within proven Center authority, and inspect masked directory/details and immutable audit history. Parent Portal credentials/PIN and Student creation remain separately owned.

## Behavior
- **Parent directory / create:** bounded server-paged, Center-authorized listing; masked contact by default, linked Student count, derived affiliated Centers and honest unavailable fields. Standalone create does not grant a synthetic Center affiliation or guess an existing identity by display name. Core standalone Parent Create is separately implemented under PAP-1304.
- **Guardian link:** one present Parent–Student association with relationship type PARENT | GUARDIAN | OTHER. This link is *current state only*: no scheduled relationships, effective intervals, END-date or primary-Guardian designation. A protected link command records actual before/after audit evidence atomically with its durable result.
- **Guardian unlink:** removes the association from the current-state relation set. The audit event and replay receipt preserve event history; there is no separate ENDED/timeline/shadow relationship dataset. Permission/access readers must deny newly unlinked Parent access immediately. Last-Guardian/access invariants fail closed when the removal could violate a proved hard contract.
- **Contacts:** separately auditable Add/Retire current contact identifiers. Contact Reveal is separately permission-gated; ordinary Table, Drawer and Detail always mask raw phone/email. Do not mark a newly added contact verified without a legitimate verification event. Do not retire the last usable login/recovery method. OTP challenges and issued sessions anchored to a retiring contact must be safely invalidated; other credentials are not changed accidentally.
- **Detail UX:** one shared BO Table–Drawer–Full Detail architecture. Existing i5 prototype and PAP-1056/PAP-1088 govern UI; stage S2 Create+Drawer must be Founder accepted before S3 List/S4 Detail/S5 Edit/S6 optional Delete FE code. Source-owned four audit fields appear consistently once PAP-1593 implements truthful created/modified provenance: Created Time, Created by (User), Last Modified Time, Last Modified by (User), with DD/MM/YYYY · HH:mm VN time, CCCD full legal actor name, unknown as em dash, never invented.

## Domain Rules
1. Core Identity is the **only** Parent, Parent Contact and Parent–Student link writer. BO, Student Epic PAP-1365 and Piner do not duplicate domain writes.
2. Unique current `(parent_user_id, student_id)` link with stable canonical ID and optimistic version. Parent and Student identities cannot be silently merged/deleted; current links must be deleted through a guarded command, not arbitrary BO SQL.
3. All privilege and row-scope checks are server enforced, using Core Access subject + exact selected Center and actual Student visibility. A Parent without a current qualifying Student/Center association is not implicitly visible to a manager merely because the manager created it.
4. Store immutable audit events with precise actor and before/after snapshot; audit history is *not* current operational state and is not reconstructed by fabricating creation events for legacy rows.
5. Idempotent exact request replay returns durable committed IDs/results; reused key with changed intent, stale version, duplicate current link or unsafe unlink results in explicit conflict, not partial success.
6. Parent Portal access is derived from an existing current canonical Guardian relationship. Last link unlink or other scope revocation invalidates the current read authorization and any dependent access must fail closed.
7. Security/financial and canonical identity hard constraints remain synchronous; unrelated derived Toppi labels and reporting do not become new hard gates without an executable safety counterexample, per PAP-742.

## UX Implications
BO route School → Parents & Guardians: reuse master Center Switcher and shared Dsa Table/Drawer/Detail. A read-only masked Table/Drawer or an attractive prototype is not server authorization. Founder approved prototype, S0 and S1; S2's authenticated Manager E2E / Founder acceptance remain pending. Preserve contact privacy, failed writes, loading, keyboard/focus/mobile geometry, and 403/409 states without showing raw PII in error messages.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity
- Owner: `pino-core/src/modules/identity`; business entities `parent_users`, `parent_contact_identifiers`, `guardian_relationships` current-only.
- Canonical immutable Parent/Student IDs; a Guardian association owns its own canonical link ID. `audit_events` and durable `command_receipts` provide provenance and replay, not an alternate relationship writer.
- BO Team OS, Piner Portal, Billing, Membership, Toppi, Open Studio, Student Intake and Pinoria only read or invoke scoped Core contracts. Student remains owned by Student Identity; membership, financial and attendance semantics remain in their respective domains.

### F2. Access Control, Actor Context, and Trust Zone
- **Actors:** actual authenticated BO Manager/Founder with effective `team.bo.access` entry plus separate feature action permissions; Piner Parent has separately authenticated Parent-Student ownership.
- **Trust:** private BO/Core transport; no public/admin control-plane exposure, no email/role-name allowlist, no direct D1 reads by BO.
- **Permissions:** use canonical source-owned `identity.parent.create` for Create; `identity.parent_directory.view` for bounded read; Contact Reveal uses `identity.parent_contact.reveal` (distinct CENTER_ONLY permission already present in PAP-1549 draft, not auto-granted). Contact Manage and Guardian Link/Unlink require separately declared, source-owned explicit BO CENTER permissions introduced by PAP-1548/PAP-1549; no implicit grant or borrowing of `student.profile.manage`. Exact new key names must be registered and verified in the respective implementation PR before exposure.
- **Scope:** exact selected authorized Center, Student current affiliation, active link and Parent resource eligibility. A standalone unlinked Parent does not become a Center-owned record. No Global fallback to cover missing Center or invalid role.
- **Deny:** anonymous 401; wrong role/Center or expired grant 403; hidden unrelated resource 404; duplicate, replay conflict or stale CAS 409. Denied requests neither mutate state nor append success audit. Raw contacts never leak via list/detail/exception.
- UI visibility and role labels cannot replace server-side Access or current-link checks.

### F3. Lifecycle and Time
- Parent ACTIVE and separately governed archive state; contact current/retired states; Guardian association either **exists** or **does not exist**.
- No Guardian `ENDED`, effective_from, effective_until_exclusive, future scheduled links or artificial primary guard. Unlink is a current-set operation with immutable event evidence.
- Server timestamps and versions govern commits. VN UI time formatting does not mutate canonical UTC/instants. Historical audit events are event-time truth, not effective-dated Guardian rows.

### F4. Mutation Safety, Idempotency, and Concurrency
- All Guardian Link/Unlink and Contact Add/Retire validate actor, selected Center and subject eligibility; the mutation, optimistic version/uniqueness proof, audit and replay receipt must commit in **one D1 atomic transaction**.
- Link duplicate/current conflict and stale unlink are 409; same durable replay key/fingerprint returns the prior committed result; key reused for changed command is 409. No orphan Student/Parent/Guardian after Intake create/void.
- The last-Guardian safety constraint must be justified by actual access and dependent-state requirements, not a speculative mandatory-guardian count. After unlink, stale Parent Portal authorization is forbidden. Contact Retire keeps a separately verified usable recovery method and revokes linked OTP sessions/challenges safely.
- Conditional SQL must recheck active Center/current relationship at **write time**; a preflight JavaScript check alone is insufficient.

### F5. Audit and Change Provenance
- Append-only Guardian LINKED/UNLINKED events with stable link/Parent/Student IDs, relationship type, actor user/type, reason, server time and redacted before/after; persist in same transaction as state/version and receipt.
- Contact Add/Retire/Reveal events redact contact values; Reveal itself is audited without logging raw phone/email. Replay returns existing receipts without duplicate creation audit.
- Unknown system/legacy actor provenance remains null/unavailable; do not pretend an actor's login email is verified full legal name. PAP-1593 owns read projections for four default audit metadata fields.
- Production with real historical rows requires separately reviewed provenance handling; never invent missing legacy creation events.

### F6. Policy, Configuration, and Decision Ownership
- **INVARIANT:** one current-only link truth, no primary/ENDED history shadow, server-enforced authorization, contact masking and audited atomic writes. Not configurable by ordinary operators.
- **POLICY:** none approved for this current-only cutover. Do not invent Center/Path override hierarchies or automated configurable guardian-count policy.
- **OPERATIONAL_DECISION:** an authorized operator chooses relationship type, link/unlink and reason for one Parent–Student pair, audited at actual action time.
- **DEPLOYMENT_CONFIG:** staging D1 binding, worker SHA, migration ordinal and release controls are infra values, never Founder policy.

### F7. Errors, Observability, and Operational Failure
- Explicit 400 invalid input; 401 anonymous; 403 unauthorized; 404 hidden/out-of-Center; 409 duplicate/stale/replay-conflict; 5xx private infrastructure errors. Never produce false 200 after failed atomic commit.
- Stable correlation/command IDs and redacted server logs. No full phone/email/contact identifiers or private actor tokens in logs. Readback after commit proves actual ID/version and current-link state.
- Parent Portal/Toppi/Billing dependent reads fail closed for unauthorized links; soft derived data can be PENDING/UNKNOWN rather than block safe canonical writes. Staging is preview only; no implicit Production promotion.

## Acceptance Criteria
- Current-only schema and writer with no temporal/primary shadow, bounded unique current link and server-side Center authorization.
- Exactly 16 existing direct Guardian SQL consumers plus planned PAP-1549 Contact SQL consumer reconciled under PAP-1548/PAP-1552; all dependent triggers, types, transports and fixtures updated as a single safe rollout boundary.
- Original migration 0021 overlap/primary/delete triggers and surviving Toppi/Walk-in/Bill Draft/Billing triggers reconciled, not silently disabled.
- Concurrency, duplicate, stale version, replay and partial-write failure cases; cross-Center, anonymous, Parent Portal revoke-after-unlink, Intake create/readback/void, PII redaction and audit tests all PASS on isolated synthetic D1 before remote Staging CD.
- G3/G4 and per-stage Founder gates assessed separately; no claims based on only local tests/PR merge or visual read-only smoke.

## Non-goals
No generic Parent/Student merge/delete, historical Guardian as-of API, scheduled relationships, inferred primary Guardian, new permission-grant defaults, raw PII in ordinary BO views, duplicate Student or Membership business writer, unapproved S3–S6 FE implementation, direct Staging reset/Production change.

## Technical Readiness
**Approved product/architecture scope, partial implementation only.** PAP-1652 records the canonical governance spec/handoff; PAP-1548+PAP-1552 own the unallocated MIG-TBD request and eventual JIT-numbered 16+1 current-only conversion; PAP-1549 owns Contacts ACL + current-only SQL; PAP-1593 owns truthful four record audit metadata projections; PAP-1551 owns authenticated BO integration/E2E. `READY_FOR_IMPLEMENTATION` permits these strictly scoped Core source tasks under their Jira owners and safety checks, not automatic merge, CD, S2 acceptance or Production. A material product ambiguity (e.g., claiming a mandatory guardian count without counterexample) requires explicit Founder clarification before that invariant is added.

## Related
- PAP-1384, PAP-739, PAP-742 (Founder-approved product decisions), PAP-1652 (registry), PAP-1548 (Guardian source), PAP-1552 (MIG-TBD, no ordinal reserved), PAP-1549 (Contacts), PAP-1593 (audit projections), PAP-1304 (Parent Create), PAP-1550/1551 (BO consumer/E2E).
- `docs/platform-foundations.md`, `docs/feature-governance.md`, `docs/access-control-doctrine.md`, `docs/features/approved/bo-operational-read-plane.md`.
- SOP PAP-184, PAP-1051, PAP-1053, PAP-1055, PAP-1056, PAP-1057, PAP-1088. Production release remains separate and manual.

## Registry update requirement
Feature record `SCH-PARENTS-GUARDIANS` / `parents-guardians-canonical` in `docs/features/feature-registry.json`; generated `docs/features/INDEX.md` from `npm run features:index`, never hand-edited.
