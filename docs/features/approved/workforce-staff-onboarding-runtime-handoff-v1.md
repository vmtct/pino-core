---
title: Workforce Staff Onboarding Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-staff-onboarding
spec_status: APPROVED
handoff_status: READY_FOR_IMPLEMENTATION
implementation_status: PARTIAL
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Subordinate to Founder-approved Workforce Staff Onboarding spec
parent_spec: docs/features/proposals/workforce-staff-onboarding.md
surfaces: pino-core, pino-team-os
---

# Workforce Staff Onboarding Runtime Handoff v1

## Two-stage Staff registration delivery — PAP-2004 / PAP-2423

Implement the target in the parent spec's two-stage section. The 15 November routing handoff below still governs the intake and selected-Center boundary. Its coupled provisioning instructions apply to the prior workflow pending cutover.

- Core attests the exact request, current actor, Center and version. Define the protected non-credential dossier Detail and audited front/back document read independently of queue projection. Reuse encrypted storage and existing Center policy where compatible.
- Add a BO review decision and durable receipt with version and idempotency protection. A first-stage approval performs no identity/account/role provisioning. The HO Founder finalization command consumes the exact receipt, rechecks eligibility for the explicit role/scope and commits the new graph once. Stale, rejected, conflicting and foreign-Center inputs fail closed.
- Verify authorization and privacy, BO approval without provisioning, HO atomic finalization and exact replay before wiring the native BO/HO screens to runtime. Keep isolated review available until authenticated Staging G3/G4 covers the replacement. Retire the review fixture at M4 and present the actual Staging workflow for separate Founder Gate 2.

Scoped technical evidence is in [PAP-2004 M2 reconciliation](https://vmtct97.atlassian.net/browse/PAP-2004?focusedCommentId=59762).

## Center routing scope amendment — 2026-11-15 (PAP-2015 / PAP-2004)

The parent spec's Founder-approved 15 November Center routing amendment (#30601) controls the new selected-Center path. Existing WFM-ONB foundation and registered feature identity are unchanged. Separate source authority from runtime evidence; no new feature code and no elevation of readiness.

Implement required active Center selection and immutable request/reservation routing using planned PAP-2007 migration (MIG-TBD until legal JIT admission). Expose a minimal active Center-option read through the existing private service binding and public Team facade; retain private R2 exact intake-version finalization, cleanup, encryption and nonenumeration. Legacy requests without Center remain Founder-only.

Use BO selected-Center transport with exact selector, authenticated actor, dedicated view/review keys and separate minimal role picker. Keep legacy global operations Founder-only. Manager approve/reject requires expected request version and durable idempotency. Scoped approval permits one active Center-compatible Staff role, new Staff-only Person/local-password graph, no existing-account/learner link. Core commit guard rechecks Center, request, actor/grants, version and exact eligible role composition before canonical atomic batch. Preserve exact two existing Center teaching permission exceptions described in parent and PAP-2943's active pa-staff HO-selected subset with staff.schedule.view_self required within the approved 68-key (66 approved Staging permissions including the five BO permissions for mission assignment view/manage, student profile edit and visit view/manage, plus PAP-3177 station checklist view and confirmation) Center-compatible ceiling. Never grant missing permissions during registration. Reject changes between selection validation and commit. The role picker, assignment validation and atomic commit guard must all reject PA role or permission drift; no global or administrative expansion. Audit selected Center, not raw sensitive values. Preserve rejection no-graph and live replay reauthorization. Team uses existing BO Center switcher and native PINO grid/Drawer; no broad Access directory read for Manager.

F3 separate PAP-2008 ACL admission, JIT ordinal/epoch/predecessor, exact local Workerd/D1 and BFF regressions, coordinated protected Core/Team Staging CD, verified runtime and full G3/G4 before Founder acceptance. Prior safety-denied automated public fixture operation is not retried or enabled by this source document. Production excluded.


## Implementation checkpoint — 2026-08-26

The Core coordinator, owning-module prepare helpers, migration `0041_workforce_staff_onboarding_receipts.sql`, private BO command transport, and focused integration tests are implemented. Current evidence is recorded in `docs/reviews/workforce-staff-onboarding-implementation-2026-08-26.md`. Readiness remains `IMPLEMENTING`: independent pre-main review is complete, including repair and regression coverage for the discovered commit-time TOCTOU P1, with no unresolved P0/P1 finding; the PINO Team BO consuming workflow is not yet claimed by this Core PR.

## Purpose

Implement the approved full greenfield Workforce Staff Onboarding v1 without resurrecting Notion identity migration, weakening Founder protections, or allowing partial Staff/User/Role graphs.

The first implementation slice is Core contract + atomic coordinator + private BO transport + tests. Team OS BO presentation may consume that contract only after Core validation is green. This handoff authorizes implementation, not production deployment.

## Authority precedence

If evidence conflicts, follow this order:

1. `docs/features/proposals/workforce-staff-onboarding.md` — Founder-approved feature authority.
2. `docs/founder-greenfield-workforce-rebaseline-2026-08-20.md` and `docs/founder-workforce-cutover-amendment-2026-08-20.md` — greenfield Workforce boundary.
3. `docs/features/approved/tos-access-control.md` and `docs/features/approved/workforce-staff-records.md` — Access and Staff Records invariants.
4. `docs/adr/0025-greenfield-workforce-identity-and-staff-records.md`.
5. This handoff for bounded implementation detail.
6. Current source, migrations, and tests as implementation evidence.

If current code cannot satisfy the approved spec without a new product/security decision, stop and return to Founder review. Do not weaken the spec to fit current code.

## Self-registration extension implementation authority — 2026-09-03

The Founder-approved employee self-registration extension in the parent spec is READY_FOR_IMPLEMENTATION under this WFM-ONB identity. This authority is intentionally materialized separately from its runtime implementation so an implementation candidate cannot authorize itself.

The bounded implementation may add: (1) a Core-owned intake toggle that is absent/OFF by default; (2) a narrow `StaffRegistrationControlPlane` service-binding RPC for non-authoritative public status/submit behind the Team public facade, with no public Core administration HTTP route; (3) a D1 technical upload-reservation state plus the canonical `PENDING` registration aggregate and review-command replay evidence; (4) versioned AES-256-GCM encrypted CCCD/payroll fields with fresh 96-bit nonce, 128-bit tag, exact registration-context AAD, and SHA-256-derived 256-bit key with only masked last-four BO projections; (5) private CCCD front/back objects in the existing `STAFF_DOCUMENTS` R2 binding; and (6) BO approve/reject composition that re-authorizes canonical roles/scopes and atomically provisions Staff + Access + external identity + assignments + one-time temporary Staff PIN only on approval.

Protected authorization is explicit: settings/pending reads require BO + `staff.record.view`; toggle requires BO + `staff.record.create` + `access.user.manage`; approval requires BO + `staff.record.create` + `access.user.manage` + `access.role.assign` for each requested scope; rejection requires BO + `staff.record.create` + `access.user.manage`. Founder role assignment remains forbidden. Toggle/review/submission events use the canonical event names in the parent spec and must exclude raw sensitive values and temporary PINs.

Protected mutation atomicity is mandatory: toggle setting/version + toggle audit commit together; approval transition + Staff/Access/PIN graph + all audits + durable replay receipt commit together; rejection transition + audit + durable replay receipt commit together. Any failure rolls back the whole D1 transaction. The winning temporary PIN may be returned only after commit and must never enter the stored replay result.

Submission must never create Staff/Access authority. Cross-store finalization uses the exact-version protocol in the parent spec: durable D1 upload reservation → private R2 uploads → one D1 finalization batch guarded by the same enabled intake version. Turning intake OFF or changing its version before finalization prevents `PENDING`; uploaded objects are deleted, and failed deletion must remain durably trackable as `CLEANUP_REQUIRED` by exact reserved keys. An earlier status/read check alone is insufficient.

Raw CCCD, bank data, temporary PINs, encryption material, and private document bytes must not enter ordinary logs, audit payloads, durable replay results, or public projections. The encrypted envelope/private documents remain linked Workforce intake evidence until a separately approved retention/deletion policy; no automatic purge or raw reveal is authorized here. Raw client filenames are never persisted. Key version starts at `1`; each envelope follows the parent spec nonce/tag/AAD/key-derivation contract, and missing/invalid secret or authentication failure fails closed and key rotation/re-encryption requires separate reviewed migration authority. Duplicate/pending retries are non-enumerating. Rejection creates no Staff/Access graph. Replay of an approval must never re-disclose the temporary PIN.

Implementation evidence must include OFF-race finalization, partial upload cleanup, cleanup-required tracking, protected permission denial, encryption-secret/authentication/AAD/nonce tests, caller-filename non-persistence, duplicate-email non-enumeration, migration portability, and protected state/audit/receipt rollback and approval replay secrecy in addition to the existing WFM-ONB atomicity tests.

This handoff does not authorize deployment, production secrets, public Core admin ingress, role-policy changes, Founder provisioning, raw-sensitive-data reveal, automatic retention/deletion policy, or a Team-side persistence authority.

## Scope

Implement three privileged Core commands behind the private BO trust boundary:

### `ONBOARD_STAFF_RECORD_ONLY`

Creates one native active StaffMember only. It does not create an Access User, external identity, link, or role assignment.

Minimum conceptual input:

```ts
{
  idempotencyKey: string;
  staff: StaffProfileInput & { displayLabel: string };
}
```

Result includes the canonical `staffMemberId` and mode.

### `ONBOARD_STAFF_WITH_ACCESS`

Creates in one atomic canonical command:

- StaffMember;
- active Access User;
- unbound `cloudflare_access` external identity for normalized email;
- explicit User → StaffMember link;
- one or more explicit non-Founder role assignments;
- domain audits;
- aggregate onboarding audit;
- durable command receipt/result evidence.

Minimum conceptual input:

```ts
{
  idempotencyKey: string;
  staff: StaffProfileInput & { displayLabel: string };
  email: string;
  assignments: Array<{
    roleId: CanonicalId<"access_role">;
    scopeType: "GLOBAL" | "CENTER" | "PATH" | "RUNNING_CLASS";
    scopeId: CanonicalId | null;
    effectiveFrom?: string;
    effectiveUntil?: string | null;
  }>;
}
```

`assignments.length >= 1` is an invariant. Every assignment is pre-authorized and must target a valid active non-Founder role.

### `PROVISION_ACCESS_FOR_STAFF`

Adds Access to one existing active canonical StaffMember that currently has no linked Access User. It creates User + external identity + explicit link + one-or-more mandatory non-Founder role assignments atomically. It must not recreate the StaffMember.

Minimum conceptual input:

```ts
{
  idempotencyKey: string;
  staffMemberId: CanonicalId<"staff_member">;
  email: string;
  assignments: Array<RoleAssignmentInput>; // at least one
}
```

The exact TypeScript request/response names may follow repository conventions, but the three behavioral contracts and invariants above are fixed.

## Non-goals

- Staff/User import, sync, mapping, checksum, or runtime read from Notion.
- CSV/bulk staff import.
- Automatic role inference from title, department, mobile, email domain, Notion fields, or historical labels.
- Founder StaffMember creation or ordinary Founder-role assignment.
- Public Core administration HTTP endpoint.
- Direct Team OS D1 writes.
- New authentication mechanism, invitation token, phone login, or bypass of Cloudflare Access.
- Workforce scheduling/timekeeping/payroll redesign.
- Production deployment or staff provisioning as part of implementation merge.

## Dependencies and prerequisites

Required domain/runtime contracts already exist:

- `workforce-identity-foundation` — `LOCAL_INTEGRATED`.
- `workforce-staff-records` — canonical StaffMember contract available.
- `tos-access-control` — canonical User/identity/role/authorization contract available.
- shared D1 and `D1AtomicWriter` are existing platform foundations.
- BO private service-binding architecture exists; onboarding must remain behind it.

A production read-only D1 credential is **not** required to implement or test locally. It remains a later `PROD_READY`/live-verification prerequisite.

## Required module boundary

Add a cross-module Core application coordinator, recommended name/location:

```text
src/app/staff-onboarding-service.ts
```

or an equivalently narrow application-orchestration module consistent with current repo conventions.

Ownership rules:

- Workforce continues to own StaffMember validation, normalization, persistence statement construction, and Staff audit semantics.
- Access Control continues to own email normalization/validation, User/external identity persistence statements, role/scope validation, Founder protection, link invariants, and Access audit semantics.
- The coordinator owns command-level validation, complete pre-authorization, idempotency/replay resolution, canonical ID allocation across the composed command, and the single final atomic commit.
- BO transport maps private authenticated input/output only. It does not implement domain rules.
- Team OS presents the workflow and calls the private Core contract only.

Do **not** implement `ONBOARD_STAFF_WITH_ACCESS` by sequentially calling existing high-level `StaffRecordsService.create`, `AccessService.createUser`, `AccessService.linkVerifiedStaffMember`, and `AccessService.assignRole`, because those methods currently own separate commits and can leave a partial graph.

Instead, introduce narrow prepare/build helpers behind the owning modules, for example conceptually:

```text
Workforce Staff Records
  validate/create ID/prepare INSERT + WORKFORCE_STAFF_CREATED audit

Access Control
  validate/create IDs/prepare User + external identity + link + role assignment statements + audits

StaffOnboardingService
  authorize all -> resolve replay -> prepare all -> one D1AtomicWriter.commit(...)
```

Public service APIs that already work must retain behavior; refactoring to share statement builders must not weaken their existing authorization/audit rules.

## Persistence and migration

A durable command-receipt facility is required because current `commandReplayEvidence` computes `idempotencyKeyHash` and `requestFingerprint` but does not persist replay result state.

Unless implementation discovery finds an already-existing durable equivalent that satisfies this contract, add one technical migration for onboarding command receipts. Recommended conceptual table:

```sql
CREATE TABLE workforce_staff_onboarding_commands (
  id TEXT PRIMARY KEY,
  idempotency_key_hash TEXT NOT NULL UNIQUE,
  request_fingerprint TEXT NOT NULL,
  command_type TEXT NOT NULL,
  status TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL
);
```

Exact table/column names may follow existing schema naming conventions. Required semantics are fixed:

- unique durable idempotency-key hash;
- stored request fingerprint;
- command type;
- successful canonical result IDs sufficient to replay the same response;
- administrator/audit linkage and created time;
- receipt is committed in the **same D1 atomic batch** as the business state it represents.

Do not write a `success` receipt before business state or in a second transaction.

Replay semantics:

- no receipt -> execute after all validation/authorization and commit one batch;
- same key + same fingerprint + successful receipt -> return the stored canonical result without new mutations/audits;
- same key + different fingerprint -> stable conflict;
- malformed/incomplete receipt or impossible canonical result -> fail closed and surface an operational integrity error; do not auto-repair silently.

No Notion mapping/provenance table is permitted for Workforce onboarding.

## Access and trust boundary

The caller must already be a verified Access principal entering through PINO Team BO/private Core.

Before any write, Core must verify:

- BO surface entitlement (`team.bo.access`) at the surface boundary;
- `staff.record.create` for commands that create StaffMember;
- `access.user.manage` for commands that create/link Access User;
- `access.role.assign` for **every** requested role assignment and its canonical scope.

Further invariants:

- `STAFF_WITH_ACCESS` and `PROVISION_ACCESS_FOR_STAFF` reject zero assignments before writes;
- Founder role is rejected by ordinary onboarding even if the actor otherwise has Access admin capability;
- target StaffMember for later provisioning must exist and be active;
- target StaffMember must not already have a conflicting Access User link;
- normalized email must not already belong to a conflicting external identity/User;
- current actor cannot use onboarding to alter or bootstrap their own protected Founder authority;
- Team OS may never use D1 credentials to bypass Core authorization.

First verified Cloudflare login continues through existing `AccessService.resolvePrincipal` email match and provider-subject binding. Do not add another identity-binding path.

## Lifecycle and time

`STAFF_RECORD_ONLY` creates canonical StaffMember state only.

Access-enabled result initially projects:

```text
PROVISIONED_AWAITING_LOGIN
  -> first verified Cloudflare Access login
ACTIVE_LOGIN_BOUND
```

These are onboarding/access projections, not a replacement for existing `access_users.status` or `workforce_staff_members.status` columns.

Role `effectiveFrom`/`effectiveUntil` must use existing canonical UTC ISO semantics and existing scope validation. Staff employment/start/DOB semantics remain Staff Records-owned.

The durable command receipt records one canonical creation instant in UTC.

## Mutation safety and concurrency

All three commands are privileged mutations and require `Idempotency-Key`.

Implementation sequence:

1. parse + normalize request;
2. derive `commandReplayEvidence` fingerprint/hash;
3. resolve existing receipt;
4. resolve actor principal and authorize all required permissions/scopes;
5. validate existing target state and role/email/link invariants;
6. allocate canonical IDs;
7. prepare all owning-module statements and audit statements;
8. prepare aggregate command audit + success receipt;
9. execute **one** `D1AtomicWriter.commit`;
10. return canonical result.

Concurrency must rely on both precondition checks and database uniqueness/conditional writes. A race that changes email/link/role state must resolve as a conflict or safe idempotent replay, never duplicate access state.

No compensating multi-step rollback is an acceptable substitute for the single atomic D1 batch for access-enabled onboarding.

## Audit and provenance

Preserve owning-domain events where applicable:

- `WORKFORCE_STAFF_CREATED`;
- `ACCESS_USER_CREATED`;
- `ACCESS_USER_STAFF_MEMBER_LINKED`;
- `ACCESS_ROLE_ASSIGNED` per assignment.

Add aggregate events:

- `WORKFORCE_STAFF_ONBOARDED` for new StaffMember commands, with mode;
- `WORKFORCE_STAFF_ACCESS_PROVISIONED` for later access provisioning.

Aggregate payload contains only canonical IDs, command mode, assignment IDs/role IDs/scope identifiers as already permitted, and idempotency-key hash/request ID. Do not duplicate legal address, DOB, government ID, mobile, raw idempotency key, or raw legacy/Notion data into audit payloads.

State, domain audits, aggregate audit, and success receipt must commit atomically.

## Policy and configuration implications

No new business policy key is introduced.

Fixed invariants in code/spec:

- greenfield identities;
- explicit link;
- role mandatory for access-enabled onboarding;
- Founder role protected;
- atomic access graph;
- no public admin ingress.

Existing custom roles, permissions, scopes, and effective dates remain Access Control data/configuration. The onboarding UI selects from existing canonical roles; it does not define role templates in this feature.

Cloudflare Access application/policy and credentials remain deployment configuration and are not modified by this implementation.

## Errors and operational failure

Use stable domain errors following current repository conventions. Required observable classes:

- invalid staff/access input;
- `ROLE_REQUIRED_FOR_STAFF_ACCESS` (or equivalent stable code) when access-enabled assignments are empty;
- duplicate/conflicting access email;
- StaffMember not found/inactive for later provisioning;
- StaffMember/User already linked or link conflict;
- role not found/inactive;
- invalid scope / unauthorized role assignment;
- protected Founder operation;
- idempotency replay mismatch;
- concurrent/uniqueness conflict;
- command receipt integrity failure;
- private Core dependency unavailable.

Do not return raw SQL, private stack traces, secrets, Staff PII, or Cloudflare internals to the UI. Logs include request/correlation ID and safe canonical IDs where repository policy permits.

If an atomic commit fails, no successful result/receipt may be returned.

## Required tests

### Core unit/domain tests

- `STAFF_RECORD_ONLY` valid create.
- Staff-only command creates no Access User/identity/link/assignment.
- `STAFF_WITH_ACCESS` valid create with one role.
- valid access-enabled create with multiple roles/scopes.
- zero-role access-enabled request denied before writes.
- ordinary onboarding cannot assign Founder role.
- invalid/inactive role denied.
- unauthorized scope assignment denied.
- duplicate normalized email denied atomically.
- existing/conflicting StaffMember link denied.
- `PROVISION_ACCESS_FOR_STAFF` succeeds for an active StaffMember-only record without recreating StaffMember.
- later provisioning rejects inactive/missing/already-linked StaffMember.
- same idempotency key + same fingerprint returns same IDs and adds no duplicate audits/state.
- same key + different fingerprint returns conflict.
- unique/race conflict leaves zero partial access graph.
- injected failure at each prepared statement boundary proves D1 atomic rollback.
- first-login principal resolution still binds the unbound expected identity and no alternative path is introduced.

### Transport/integration tests

- BO private command requires authenticated Access principal.
- missing `team.bo.access`/feature permissions fail closed.
- transport never accepts a public/untrusted actor context.
- response exposes only intended canonical result data.
- request ID/idempotency handling is stable.

### Team OS tests

When the consuming UI is implemented:

- staff-record-only mode hides/disables access fields and clearly states no login is created;
- access-enabled mode cannot submit with zero roles;
- role/scope review matches the request sent to Core;
- existing StaffMember can run explicit access-provision action;
- permission-denied state hides controls but direct server request is still denied by Core;
- retry after ambiguous client/network failure reuses the same idempotency key.

## Validation commands

Core implementation PR must pass repository-standard validation at minimum:

```bash
npm ci
npm run types
npm run migrate:local
npm run verify
```

If the migration/index/feature registry changes during implementation, also run the relevant repository generators/verifiers already included by `npm run verify`.

Team OS consuming PR must run that repository's standard CI/type/test/build validation and name `featureId: workforce-staff-onboarding` in implementation evidence.

## Rollout and rollback safety

Founder approved **direct rollout**, not a pilot gate.

Meaning:

- do not add a pilot allowlist, staged cohort policy, or temporary per-staff feature flag as product behavior;
- after implementation + independent audit + `PROD_READY` + explicit production release, the capability is available for the full intended staff onboarding population;
- each individual command remains fail-closed and idempotent;
- rollout does not bulk-create staff automatically; each admin-confirmed command remains explicit unless a future approved bulk capability says otherwise.

Rollback:

- code/runtime rollback must not delete already-created canonical StaffMember/User/role records;
- if a post-release defect threatens correctness/security, disable the onboarding entry point or roll back runtime while preserving committed canonical state for investigation;
- remediation of a successfully committed onboarding uses existing explicit Staff/Access lifecycle operations, never direct D1 deletion from Team OS;
- production verification must confirm the private BO route, permission enforcement, atomic command, replay, and first-login behavior before declaring `LIVE`.

## Implementation stop conditions

Implementation agent must stop and return for Founder/architecture review if implementation would require any of the following:

- importing or programmatically reading Notion Staff/User data;
- a public Core admin endpoint;
- role inference or roleless access-enabled onboarding;
- creating/assigning Founder authority through ordinary onboarding;
- a second login/auth mechanism;
- sequential non-atomic access graph writes because module APIs cannot be safely refactored;
- direct Team OS D1 mutation;
- a new business policy or role semantic not already owned by Access Control;
- changing the approved direct-rollout decision into an allowlist/pilot product behavior;
- weakening current Founder recovery protections;
- any new product/security decision not resolved by the parent spec.

A technical-only durable command-receipt migration consistent with this handoff is **not** a stop condition.

## Definition of Done

Implementation is complete for local integration when:

- all three commands exist behind private BO/Core trust boundaries;
- owning module invariants remain authoritative;
- access-enabled commands require >=1 explicit non-Founder role assignment;
- complete access graph + audits + receipt commit atomically;
- durable replay semantics are proven by tests;
- later access provisioning for StaffMember-only records works;
- no Notion runtime dependency/public Core admin route is added;
- required Core validation is green;
- Team OS BO consumer is either implemented and validated or has a separately bounded consuming PR against the finalized Core contract;
- implementation evidence records exact schema migration and transport contract;
- an independent spec/code/test audit reports no unresolved P0/P1 drift.

This state is `LOCAL_INTEGRATED`/implementation evidence only. Production remains separately gated.

## Independent audit

Before `STAGING_READY`/`PROD_READY`, a fresh reviewer/agent must compare:

```text
Founder-approved Workforce Staff Onboarding spec
  <-> READY_FOR_IMPLEMENTATION handoff
  <-> Core coordinator + module helpers + migration + BO transport
  <-> Team OS consumer when present
  <-> automated authorization/atomicity/idempotency/concurrency tests
```

Audit must explicitly verify:

- no Notion Workforce identity import path was introduced;
- no roleless access-enabled success path exists;
- Founder protections are intact;
- every access graph is atomic;
- command receipts cannot claim success without canonical state;
- retry/replay cannot duplicate Staff/User/role state;
- direct rollout adds no hidden pilot policy but still respects explicit production release authority;
- production verification plan includes aggregate D1 readiness once read-only credential access is available.
