---
title: Workforce Staff Onboarding
document_type: FEATURE_SPEC
feature_id: workforce-staff-onboarding
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved direct implementation authority
surfaces: pino-core, pino-team-os
related_adrs: docs/adr/0025-greenfield-workforce-identity-and-staff-records.md
code_modules: workforce, access-control, BO administration
---

# Workforce Staff Onboarding

## Founder-approved two-stage Staff registration — PAP-2004 / PAP-2423

The [two-stage decision](https://vmtct97.atlassian.net/browse/PAP-2004?focusedCommentId=53528) and [BO dossier Detail decision](https://vmtct97.atlassian.net/browse/PAP-2004?focusedCommentId=59659) define the target for the native BO/HO Staff module under PAP-220. The 15 November Center routing amendment continues to govern intake and Center binding. Its coupled Manager provisioning and masked-only Detail describe the prior workflow pending cutover.

1. BO reviews the dossier in its authorized selected Center. Keep the queue minimized. A separately authorized exact-request Detail may show submitted non-credential fields, including full CCCD and both private images, bank account, holder and branch, submission Center and consent. Authorize each image read against the request, actor and Center. Audit access and avoid public links, storage keys or credential disclosure. BO records an approve/reject decision against the expected request version. Approval produces a durable reviewed receipt for HO and leaves Person, Staff, User and role assignments untouched.
2. HO Founder consumes the exact reviewed receipt and request version and explicitly chooses an eligible role and scope. Finalization creates the new Person with Staff identity, Staff record, User and assignment atomically and idempotently. Duplicate identities require explicit reconciliation. Employment activation remains a separate lifecycle decision.

The M1 synthetic workflow is review evidence. Runtime cutover requires the Core, Team, migration and authorization contracts and authenticated positive and negative checks. See [M2 evidence and cutover sequence](https://vmtct97.atlassian.net/browse/PAP-2004?focusedCommentId=59762).

## Founder-approved Center routing amendment — 2026-11-15 (PAP-2004 / PAP-2015)

Decision authority: [PAP-2004 — Manager Staff Registration Approval, Founder approval #30601](https://vmtct97.atlassian.net/browse/PAP-2004?focusedCommentId=30601), under PAP-220 Staff. This is an amendment to existing WFM-ONB, not a new capability or revival of the retired Center-specific link. Supersedes earlier unscoped Manager review authorization only; password amendment and privacy, audit, identity and atomicity invariants remain binding.

- Retain a single public Join URL. Anonymous GET may return only active Center IDs and display labels, together with intake availability. New submission requires exactly one explicit active canonical Center, validated by Core. No default selection, tokenized per-Center link, public administration, or client-side authority. Core persists immutable selected Center on the non-authoritative request and upload reservation; finalization checks matching Center and continued active status. Duplicate pending email returns generic PENDING without rerouting or disclosure. Legacy NULL Center remains Founder-only with no inferred backfill.
- BO Manager review requires current explicit Center, BO surface and dedicated CENTER-only staff.registration.view (queue) and staff.registration.review (approve/reject). Core independently checks each immutable request matches the same active authorized Center. Queue projection is minimal (request ID, display name, selected Center, submitted time and version); no public/private raw CCCD, account verifier, bank or file access. The role-option projection is limited to eligible Staff roles. Founder retains a separate authenticated global legacy review and intake administration path; no global management rights are assigned to Manager.
- Manager approval provisions a new Staff-only Person and linked local Access account, with exactly one eligible Staff role assignment in the selected Center. No existing account/learner linking, global grant, Manager/Founder role or general Access administration on this path. Eligibility is based on permission composition: Center-compatible TOS SELF_STAFF_ONLY keys plus the two existing bounded teaching keys session.roster.view and session.evidence.submit. Arbitrary BOTH/BO capabilities are not allowed. PAP-2943 admits only the active custom role with canonical key pa-staff and the exact founder-approved 51 Center-compatible permission keys pinned by Core. The exception is for one new assignment in the same selected Center only; permission additions, removals, role rename or archival fail closed. No role composition changes or general role administration are admitted. Recheck current role permissions, actor grants, active Center, PENDING/version and request scope in the same atomic Core batch as canonical graph, status, audit and durable receipt; reject does not provision anything. Replay reauthorizes live and binds Center, expected version and decision in the fingerprint.
- Staging implementation and review gates remain separate: numbered migration PAP-2007, ACL admission PAP-2008, local regression, canonical prototype/usable UI G3 and authenticated G4 with negative scopes, exact protected CI/CD, Founder acceptance. No claim of runtime readiness, no Production authorization. Coordinate Core and Team cutover so incompatible old/new intake forms cannot accidentally create new NULL-routed requests. No previously denied automated applicant submission is authorized by this amendment.


## Employee self-registration extension — 2026-09-02

Founder-approved WFM-ONB extension adds a public employee-intake surface without granting public onboarding authority. The public PINO Team surface is `join.pinohouse.art/staff/register`; Core exposes no public HTTP administration endpoint and accepts intake only through the narrow `StaffRegistrationControlPlane` service-binding RPC.

Approved flow and invariants:

1. The canonical intake toggle is stored in Core and is **OFF by default**. Absence of a setting row means OFF. When OFF, status renders the closed experience and Core rejects submit even if the URL is known directly.
2. Public submission creates only a non-authoritative `PENDING` registration request. It must not create a StaffMember, AccessUser, Cloudflare identity, role assignment, Staff PIN, or surface entitlement.
3. The employee form collects legal/display name, personal email, mobile, date of birth, current address, CCCD number, CCCD front/back images, and payroll bank name/account/holder with optional branch.
4. CCCD and payroll fields are sensitive Workforce intake data. Full sensitive values are stored only inside a versioned AES-GCM encrypted envelope; D1 may retain bounded last-four projections solely for masked BO review. Plaintext sensitive values must not enter audit, logs, idempotency receipts, or ordinary projections.
5. CCCD images are private objects in the canonical `STAFF_DOCUMENTS` R2 binding. D1 stores only request linkage, object key, MIME type, byte size, SHA-256, ETag, side, and creation time. Raw client-supplied filenames are never persisted; any display label is server-generated solely from document side plus validated MIME type and contains no caller-controlled text. No public object URL is created.
6. BO review is masked by default: identity and payroll values surface as last-four projections and document-presence indicators. Raw sensitive-field reveal is not part of this extension.
7. Approval remains privileged BO authority. The Manager must explicitly choose at least one active non-Founder role and canonical scope; Core re-authorizes and atomically creates Staff + Access + external identity + assignments + temporary Staff PIN.
8. Rejection closes the intake request and creates no canonical Staff or Access graph. Review commands require durable idempotency evidence and fail closed on stale/concurrent review.
9. The winning approval response may reveal the temporary Staff PIN once; replay must never re-disclose it. Manager-supplied PIN remains forbidden.
10. `join.pinohouse.art` is host-bounded to the employee registration page, its public registration API facade, framework assets, and favicon; BO/TOS/Founder surfaces are not reachable from that host.
11. The intake toggle is an operational abuse kill-switch, not an authentication boundary. Rate limiting/Turnstile may be added as defense in depth without changing Staff/Access authority.

### Local password authentication amendment — 2026-09-03

This amendment supersedes the Cloudflare-identity and temporary-PIN bootstrap portions of the self-registration flow above. The registration form now collects a Staff password together with confirmation. Core immediately converts that password into Access-owned PBKDF2-SHA256 verifier material using the deployment `STAFF_PASSWORD_PEPPER`; plaintext password and confirmation are never persisted.

A `PENDING` registration remains non-authoritative and still creates no StaffMember, AccessUser, role assignment, session, or surface entitlement. It may persist only the prepared password verifier material needed to provision the approved account. Approval atomically creates the canonical StaffMember, local-only AccessUser, explicit role/scope assignments, and `access_staff_password_credentials`; it creates **no** `access_user_external_identities` row and issues **no** temporary Staff PIN. The approved request clears its pending verifier columns in the same transaction. Rejection also clears those columns.

For this registration path, `access_users.id` is canonical identity, email is the normalized login identifier, and password is the primary credential. Google identity and Cloudflare Access identity are not part of the target staff identity chain. Existing Cloudflare and Staff-PIN paths remain temporary compatibility ingress for already-provisioned accounts until their separately gated cutover is complete. Staff PIN is retained only as an optional shared-device authentication method and is no longer the self-registration bootstrap credential.

The normal Team session is an opaque local-password session in an HttpOnly + Secure + SameSite=Strict cookie. BO, Workforce, Workforce Planning, and TOS Learning resolve that session in Core before considering the transitional Cloudflare fallback. Legacy Staff-PIN sessions remain distinct during cutover so a PIN token cannot be misinterpreted as a password session.

### Self-registration Platform Foundations addendum

#### Authority and permissions

- Anonymous callers may only read intake OPEN/CLOSED state and submit a non-authoritative intake through the bounded Team facade → private `StaffRegistrationControlPlane` binding. They receive no Staff, Access, role, document-read, or review capability.
- BO pending-list/settings reads require normal BO surface authorization plus `staff.record.view`.
- Changing the intake toggle requires BO surface authorization plus **both** `staff.record.create` and `access.user.manage`. Job title, Team route visibility, or possession of the public URL is never authorization.
- Approval requires BO surface authorization, `staff.record.create`, `access.user.manage`, and `access.role.assign` for every requested canonical scope. Founder role assignment remains forbidden.
- Rejection requires BO surface authorization plus `staff.record.create` and `access.user.manage`; it creates no Staff/Access graph.
- Core re-authorizes every protected mutation at execution time. No Team-side authorization cache is authoritative.

Canonical audit events for this extension are `WORKFORCE_STAFF_REGISTRATION_INTAKE_TOGGLED`, `WORKFORCE_STAFF_REGISTRATION_SUBMITTED`, `WORKFORCE_STAFF_REGISTRATION_APPROVED`, and `WORKFORCE_STAFF_REGISTRATION_REJECTED`. Toggle/review events identify the authenticated actor and request/registration IDs but never raw CCCD, bank data, encryption material, private document bytes, or temporary PINs.

Protected mutations are transaction-bound. A toggle change commits the settings row/version change and `WORKFORCE_STAFF_REGISTRATION_INTAKE_TOGGLED` audit in one D1 atomic transaction or neither commits. Approval commits the PENDING→APPROVED transition, Staff/Access/identity/assignments/PIN-credential graph, all domain/aggregate audits, and durable review replay receipt in one D1 atomic transaction; rejection commits the PENDING→REJECTED transition, rejection audit, and durable replay receipt in one D1 atomic transaction. Any stale guard, authorization failure, receipt conflict, audit-write failure, or graph-write failure aborts the whole protected mutation. The one-time temporary PIN is returned only after the winning approval transaction commits and is never persisted in replay evidence.

#### Lifecycle and cross-store consistency

The externally meaningful lifecycle is `PENDING -> APPROVED | REJECTED`. Before `PENDING` exists, implementation must use a **durable technical upload reservation** in D1; `UPLOADING`, `ABORTED`, and `CLEANUP_REQUIRED` are technical consistency states only and must not be presented as accepted registration state.

Submission protocol is fail-closed and version-bound:

1. read the current intake row; absence/OFF rejects immediately; capture the exact settings version;
2. create a D1 upload reservation with request-scoped random object keys only if the toggle is still `enabled=1` at that exact version; the reservation contains no plaintext CCCD/bank fields;
3. upload the two validated private CCCD objects to the reserved `STAFF_DOCUMENTS` keys;
4. finalize in one D1 atomic batch only if the toggle is still `enabled=1` at the same version: create the encrypted `PENDING` request, document metadata, audit evidence, and mark the reservation finalized;
5. if upload/finalization fails or the toggle version changes, no `PENDING` request may be created. Uploaded objects are deleted and the reservation is marked `ABORTED`; any failed object deletion leaves the exact reserved keys in `CLEANUP_REQUIRED` so a bounded cleanup retry can remove them. Sensitive R2 bytes must never become an untracked orphan.

A public retry for an already-pending normalized email returns the same generic `PENDING` outcome and must not disclose whether the identity previously existed. A request that races an OFF transition fails as CLOSED even if its initial status read was OPEN.

#### Sensitive-data lifecycle and configuration

- The encrypted registration envelope and linked private CCCD objects are retained as canonical Workforce intake evidence across `PENDING`, `APPROVED`, and `REJECTED` until a separately approved retention/deletion policy exists. This extension authorizes **no automatic purge and no raw-sensitive reveal**.
- Encryption starts at envelope/key version `1` using AES-256-GCM. `STAFF_REGISTRATION_PII_KEY` is an opaque UTF-8 deployment secret of at least 32 bytes, never a committed var; implementation derives the 256-bit key as SHA-256(secret). Every envelope uses a fresh CSPRNG-generated 96-bit nonce that is never reused with the same key, a 128-bit authentication tag, and AAD exactly `WFM-ONB|staff-registration-pii|v1|<registrationRequestId>`. The envelope persists version, nonce, and ciphertext+tag in base64url form; decrypt must reconstruct and verify the same AAD before returning plaintext. Missing/invalid key material, malformed envelope, nonce length mismatch, or authentication failure fails closed. Changing key version, re-encryption, or key-retirement semantics requires a separate reviewed technical migration; implementations must not silently reinterpret existing ciphertext.
- Object MIME/size limits and generic validation errors are enforced before storage. Public errors must not echo CCCD/bank values or enumerate existing Staff/Access identities. CLOSED is generic forbidden; storage/dependency failure is generic unavailable; duplicate/pending retry remains generic `PENDING`.
- Rate limiting/Turnstile are deployment defense in depth. The Core security boundary remains the OFF-by-default toggle, bounded input/file limits, non-enumerating responses, private storage, and non-authoritative submission semantics.

#### Acceptance additions

Implementation evidence must cover: anonymous submission creates no Staff/Access state; OFF-by-default and direct-submit rejection; toggle permission denial; approval scope re-authorization; rejection creates no Staff/Access graph; exact-version OFF race during R2 upload/finalization; partial upload cleanup; cleanup-required tracking when R2 deletion fails; no plaintext sensitive data or caller-controlled filenames in D1/audit/replay/log projections; AES-GCM nonce uniqueness/AAD/tag/key-derivation behavior; duplicate-email non-enumeration; encryption-key missing/invalid failure; toggle state/audit rollback; approval/rejection state+audit+receipt atomic rollback; approval replay without temporary-PIN redisclosure; and migration portability for the upload-reservation + intake schema.

## Bounded Staff PIN reset extension — 2026-09-02

Founder-approved extension of the existing WFM-ONB credential lifecycle. This reopens the slice from the prior `IMPLEMENTED / STAGING_READY` checkpoint to `PARTIAL / IMPLEMENTING`; the 2026-08-31 staging evidence remains historical evidence for v1 and does not prove this extension.

The BO management flow adds one bounded action for an authorized administrator to reset the PIN of an existing active Staff-linked Access User:

1. the administrator selects the Staff user and confirms **Reset PIN**;
2. Core, never the administrator, generates a six-digit temporary PIN;
3. the winning command response may disclose that temporary PIN exactly once;
4. the prior Staff PIN becomes invalid immediately and active Staff-PIN sessions are revoked;
5. the credential moves to `ROTATION_REQUIRED`;
6. the Staff member uses the existing self-service PIN change flow to choose a distinct official PIN before normal Staff-PIN login resumes.

Security and ownership invariants:

- the administrator must have `access.user.manage`; BO visibility is not authorization;
- effective Founder targets remain protected; Staff PIN reset is not a Founder recovery control;
- the reset target must resolve to an active Access User explicitly linked to an active canonical StaffMember and a canonical Cloudflare login identity;
- Manager/Founder never supplies or chooses the Staff member's replacement PIN;
- reset requires an idempotency key and durable replay evidence; same key + same request is safe to retry, while replay must never re-disclose the temporary PIN;
- same key + different target/fingerprint is a conflict;
- PIN verifier material remains salted/peppered; plaintext temporary PIN is never persisted in D1 receipts or audit;
- reset, session revocation, audit evidence, and durable command receipt must commit atomically or fail closed;
- WFM-STAFF continues to own Staff record/profile semantics; WFM-ONB owns bootstrap/reset/activation credential lifecycle composition;
- no new public Core ingress, identity system, role semantics, or Cloudflare Access policy is introduced.

The intended BO UX is Staff selection → reset confirmation → one-time temporary PIN reveal/copy state. It must not expose a free-form “set PIN for Staff” field.

## Staging readiness checkpoint — 2026-08-31

Fresh current-main reconciliation confirmed the full v1 implementation across Core and Team and passed the required non-production validation at that checkpoint. The staging-readiness audit recorded no unresolved P0/P1 drift.

That checkpoint established `IMPLEMENTED` / `STAGING_READY` for v1 only. The 2026-09-02 bounded Staff PIN reset extension supersedes that readiness state until fresh implementation and staging evidence are produced. It never authorized production migration, deployment, real Staff provisioning, or Cloudflare Access policy changes.

## Implementation checkpoint — 2026-08-26

The Core runtime slice is implemented on the focused implementation branch: all three commands, private BO transport, one-batch composed persistence, durable replay receipts, stable failures, and automated authorization/atomicity/idempotency coverage. The feature remains `PARTIAL` / `IMPLEMENTING` until independent pre-main review and the separately bounded PINO Team BO consumer are complete. No staging or production readiness is claimed.

## Intent

Provide one governed greenfield path for an authorized PINO administrator to create a native StaffMember and, when required, provision that person to authenticate into PINO Team surfaces.

This approved v1 closes the operational gap between the live TOS Access perimeter and the existing Core primitives for StaffMember, Access User, Cloudflare Access identity, explicit role assignment, and explicit StaffMember linking.

## Approved Founder decisions — 2026-08-26

1. **V1 is full.** It supports both `STAFF_RECORD_ONLY` and `STAFF_WITH_ACCESS` onboarding, plus explicit later access provisioning for an existing StaffMember.
2. **Role is mandatory for access.** `STAFF_WITH_ACCESS` and later access provisioning cannot commit an active Access User without at least one explicit non-Founder role assignment in the same confirmation.
3. **Rollout is direct.** There is no pilot/allowlist product gate. After implementation reaches `PROD_READY` and an explicit production release is approved, the capability may be used for the full intended staff population. Direct rollout does not waive fail-closed validation, audit, rollback, or production verification.

## Behavior

### Mode A — `STAFF_RECORD_ONLY`

An authorized BO administrator creates one native canonical StaffMember without creating an Access User. This is valid canonical state and grants no TOS/BO access. The record may later be upgraded through an explicit `PROVISION_ACCESS_FOR_STAFF` command.

### Mode B — `STAFF_WITH_ACCESS`

One confirmation creates and atomically commits:

1. one native StaffMember;
2. one active Access User;
3. one unbound `cloudflare_access` external identity for the normalized login email;
4. an explicit Access User → StaffMember link;
5. **at least one** explicit, authorized, non-Founder role assignment with canonical scope;
6. domain audit events plus aggregate onboarding command evidence.

The first verified Cloudflare Access login binds the provider subject through the existing Access principal-resolution contract. Onboarding never pre-populates or invents a provider subject.

### Mode C — `PROVISION_ACCESS_FOR_STAFF`

For an existing active StaffMember that has no linked Access User, one confirmation atomically creates the Access User, unbound Cloudflare identity, explicit StaffMember link, and at least one non-Founder role assignment. It must not recreate or duplicate the StaffMember.

The BO UI must show StaffMember data, login email, all role/scope assignments, and resulting surface access before confirmation. It must never infer access from title, department, Notion fields, mobile number, or historical labels.

## Domain Rules

1. **Greenfield only.** StaffMember and Access User identities are canonical Core identities. Notion Staff/User records are not imported, migrated, mapped, checksummed, mirrored, or production authority.
2. **Notion is human reference only.** Runtime onboarding code must not read Notion.
3. **Founder remains independent of StaffMember.** The protected Founder Access User may validly have `staffMemberId = null`; onboarding must not fabricate a Founder StaffMember.
4. **StaffMember-only is valid.** A StaffMember without an Access User is valid and has no Team access.
5. **Access-enabled onboarding is never roleless.** Every access-enabled confirmation must contain at least one valid non-Founder role assignment and all such assignments commit in the same atomic command.
6. **Access identity is email-based before first login.** The external identity stores normalized Cloudflare Access email with `provider_subject = null` until verified first login.
7. **Staff link is explicit.** No inference or auto-link by email/mobile/title is allowed.
8. **Role and scope are explicit.** Role, permission, and scope use canonical Access Control definitions only.
9. **Founder role is protected.** Ordinary onboarding cannot create, duplicate, infer, or assign Founder authority.
10. **No public Core HTTP administration ingress.** Administration remains behind PINO Team/private Core trust boundaries. The registration extension may accept non-authoritative intake only through the narrow private service-binding RPC behind the bounded Team public facade.
11. **Fail closed on ambiguity.** Duplicate email, duplicate or conflicting StaffMember/User link, invalid/inactive role, invalid scope, stale state, replay mismatch, or protected-Founder attempt rejects the whole command.
12. **No partial access graph.** A successful access-enabled command cannot leave StaffMember/User/identity/link/role state partially committed.
13. **TOS is staff work; BO is management.** Canonical onboarding/approval belongs to BO, never staff self-service TOS. Public self-registration is intake-only and grants no Staff/Access authority.

## UX Implications

V1 is a bounded BO workflow rather than a generic D1/data editor:

- **Staff** — choose `STAFF_RECORD_ONLY` or access-enabled mode and enter canonical StaffMember fields.
- **Access** — for access-enabled mode, enter intended Cloudflare Access email.
- **Authority** — choose one or more existing non-Founder roles and explicit scopes. Empty role selection is invalid.
- **Review** — render exact StaffMember, login email, assignments, and expected TOS/BO entitlement effect.
- **Confirm** — one privileged command carrying a stable idempotency key.
- **Result** — return canonical IDs and `awaiting first verified login` when access was provisioned.

For an existing StaffMember, BO exposes a separate explicit “Provision access” action rather than silently upgrading the record during unrelated edits.

## Platform Foundations Review

Status: **COMPLETE**.

### F1. Domain Authority and Canonical Identity

- Workforce owns canonical `StaffMember`.
- Access Control owns `AccessUser`, external identity, role assignment, and authorization.
- `pino-team-os` owns BO presentation only.
- Cross-module composition belongs in a Core application coordinator. Workforce must not absorb Access ownership and Access must not absorb Staff Records ownership.
- IDs are new Core canonical IDs only; there is no Workforce legacy identity mapping.

### F2. Access Control, Actor Context, and Trust Zone

#### Actors

- Onboarding administrator: authenticated BO actor with effective permissions.
- Target staff member: not an actor during admin creation; later authenticates through Cloudflare Access.
- Founder: protected recovery/administration actor and may remain unlinked to StaffMember.

#### Trust Zone and Data Exposure

- BO/private Core only; no public administration endpoint.
- Staff PII is returned only to authorized BO surfaces and must be redacted from ordinary logs.

#### Permissions

Existing permissions are authoritative and sufficient for v1:

- `team.bo.access` for BO surface entry;
- `staff.record.create` for new StaffMember creation;
- `access.user.manage` for Access User creation/linking;
- `access.role.assign` for every requested role/scope assignment.

The implementation must authorize **all required permissions before any write**. No aggregate bypass permission is introduced in v1.

#### Scope and context

- Role assignment scope remains canonical `GLOBAL`, `CENTER`, `PATH`, or `RUNNING_CLASS`.
- Ordinary onboarding denies Founder role assignment.
- Existing StaffMember access provisioning requires an active canonical StaffMember and no conflicting existing link.
- UI visibility is not authorization; Core re-checks every mutation.

### F3. Lifecycle and Time

Staff record lifecycle is existing Workforce authority. Access-enabled onboarding adds an operational projection only:

`PROVISIONED_AWAITING_LOGIN -> ACTIVE_LOGIN_BOUND`

`STAFF_RECORD_ONLY` remains a valid StaffMember state outside Access lifecycle. `PROVISION_ACCESS_FOR_STAFF` may later create the access graph.

Role effective dates use existing canonical UTC ISO instant semantics. Employment dates remain Staff Records authority.

### F4. Mutation Safety, Idempotency, and Concurrency

- Every onboarding/provision-access confirmation requires an `Idempotency-Key`.
- Existing `commandReplayEvidence` supplies the hashed idempotency key and request fingerprint but does not persist a durable receipt. V1 therefore authorizes a small technical command-receipt persistence boundary if no equivalent durable facility exists at implementation time.
- Same key + same fingerprint returns/reconstructs the same successful canonical result; same key + different fingerprint is a conflict.
- `STAFF_WITH_ACCESS` and `PROVISION_ACCESS_FOR_STAFF` use **one D1 atomic commit** for canonical writes, role assignments, audit events, and durable command receipt/result evidence.
- `STAFF_RECORD_ONLY` also uses one atomic commit for StaffMember + audit + command receipt.
- Implementation agent must not compose current high-level mutators sequentially when they each commit independently. It should introduce narrow prepare/statement-builder helpers behind existing module ownership and let the cross-module coordinator commit once with `D1AtomicWriter`.
- Unique constraints and pre-write reads protect duplicate email/link conflicts; the final atomic write remains authority under concurrency.

### F5. Audit and Change Provenance

Successful commands record the existing domain events for the state they create plus one aggregate command event:

- `WORKFORCE_STAFF_CREATED` when a StaffMember is created;
- `ACCESS_USER_CREATED` when an Access User is created;
- `ACCESS_USER_STAFF_MEMBER_LINKED` when linked;
- `ACCESS_ROLE_ASSIGNED` for each assignment;
- `WORKFORCE_STAFF_ONBOARDED` or `WORKFORCE_STAFF_ACCESS_PROVISIONED` as aggregate command evidence.

Audit identifies the administrator, canonical targets, mode, assignment IDs, request/correlation ID, and idempotency-key hash. It does not duplicate sensitive profile fields or claim Notion provenance.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- greenfield Core identities only;
- explicit User ↔ StaffMember link;
- role mandatory for access-enabled onboarding;
- explicit role/scope assignments;
- Founder protection;
- no public admin ingress;
- atomic access graph;
- Notion is not runtime/migration authority for Workforce identity.

#### `POLICY`

No new policy in v1. Existing Access role/permission configuration remains authoritative.

#### `OPERATIONAL_DECISION`

- which person to onboard;
- `STAFF_RECORD_ONLY` versus `STAFF_WITH_ACCESS`;
- entered canonical staff data;
- selected non-Founder roles/scopes/effective dates;
- later provisioning of access for a StaffMember-only record.

#### `DEPLOYMENT_CONFIG`

Cloudflare Access policy/application configuration, Worker bindings, environment credentials, and explicit production release remain deployment concerns.

### F7. Errors, Observability, and Operational Failure

Stable fail-closed classes must cover:

- invalid input / empty role assignment for access-enabled mode;
- duplicate normalized Access email;
- StaffMember/User/link conflict;
- role not found, inactive, invalid scope, or unauthorized scope;
- stale/concurrent state;
- idempotency replay mismatch;
- protected Founder operation;
- dependency/runtime unavailable.

Private diagnostics carry correlation/request ID and avoid unnecessary PII. Aggregate readiness may expose counts only. First-login binding continues to use existing `resolvePrincipal`; no fallback phone/Notion/token path is added.

## Acceptance Criteria

- Authorized BO admin can create `STAFF_RECORD_ONLY` without creating access state.
- Authorized BO admin can create `STAFF_WITH_ACCESS` and receive one canonical StaffMember, Access User, unbound Cloudflare identity, explicit link, and one-or-more explicit non-Founder role assignments.
- Access-enabled confirmation with zero roles is rejected before writes.
- An existing active StaffMember can receive access later without duplicate StaffMember creation.
- Duplicate/conflicting/replayed-different commands fail closed and cannot leave partial canonical graph.
- Same idempotency key + same request is safe to retry and resolves to the same canonical result.
- First verified Cloudflare Access login binds the expected subject and resolves the same canonical User.
- Unauthorized/Founder-escalating attempts are denied server-side.
- No Notion runtime access and no public Core admin route are introduced.
- Direct rollout requires normal `PROD_READY` evidence and explicit production promotion; there is no pilot product gate.
- Authorized BO admin can reset an active Staff-linked user's PIN without supplying the replacement PIN.
- A successful reset invalidates the prior PIN, revokes active Staff-PIN sessions, returns a temporary PIN only on the winning response, and leaves the credential `ROTATION_REQUIRED`.
- Replay of the same successful reset never re-discloses the temporary PIN; changed-target replay with the same idempotency key conflicts.
- Staff must use the existing self-service rotation flow before normal Staff-PIN login resumes.

## Non-goals

- importing/migrating/mirroring Staff/User from Notion;
- automatic title/department/legacy-role → Access role mapping;
- bulk CSV staff import;
- a second identity system in Team OS;
- parent/learner onboarding;
- scheduling, payroll, compensation, or employment-policy changes;
- Cloudflare Access provider reconfiguration;
- creating a Founder StaffMember;
- Manager/Founder choosing or directly setting another Staff member's official PIN;
- production deployment as part of implementation merge.

## Technical Readiness

Status: **COMPLETE — READY_FOR_IMPLEMENTATION**.

Implementation authority is bounded as follows:

1. Add a Core cross-module `StaffOnboardingService` (or equivalently named application coordinator) that composes Workforce + Access without transferring module ownership.
2. Add private BO command transport for `STAFF_RECORD_ONLY`, `STAFF_WITH_ACCESS`, and `PROVISION_ACCESS_FOR_STAFF`.
3. Add narrow prepare/statement-builder helpers to existing Workforce/Access modules so authorization/normalization/domain invariants are reused while one coordinator owns the final atomic `D1AtomicWriter` commit.
4. Add durable idempotency command receipts. A technical-only migration is authorized if no existing durable receipt table can satisfy replay semantics.
5. Preserve current first-login Cloudflare subject binding rather than adding invitation tokens or another authentication mechanism.
6. Add Core tests for authorization, zero-role denial, Founder protection, atomic rollback, duplicate email/link, idempotent replay, replay mismatch, concurrency conflict, and later access provisioning.
7. Add Team OS BO UI only against the new private Core contract; no direct Team D1 mutation.
8. Extend the existing coordinator/receipt model with the bounded Staff PIN reset command; reuse the existing Staff self-rotation endpoint rather than inventing a second activation mechanism.
9. Direct rollout is permitted only after independent audit, fresh staging evidence for the extension, `PROD_READY`, explicit production release, and live verification.

No unresolved Founder/business decision remains. If implementation uncovers a new product/security semantic not covered here, Implementation agent must stop and return to Founder review.

## Related

- `docs/founder-greenfield-workforce-rebaseline-2026-08-20.md`
- `docs/founder-workforce-cutover-amendment-2026-08-20.md`
- `docs/features/approved/workforce-identity-foundation.md`
- `docs/features/approved/workforce-staff-records.md`
- `docs/features/approved/tos-access-control.md`
- `docs/features/approved/tos-access-control-greenfield-bootstrap.md`
- `docs/features/approved/bo-operational-read-plane.md`
- `docs/feature-governance.md`
- `docs/platform-foundations.md`
- `docs/adr/0025-greenfield-workforce-identity-and-staff-records.md`

## Registry update requirement

Register `workforce-staff-onboarding` as `APPROVED`, foundation review `COMPLETE`, readiness `IMPLEMENTING` while this bounded extension is under implementation, with the subordinate runtime handoff referenced by the registry.
