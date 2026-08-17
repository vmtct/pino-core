---
title: TOS Access Control Runtime Handoff v2
document_type: CODEX_HANDOFF
feature_id: tos-access-control
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_CODEX
canonical_repo: pino-core
authority: Technical implementation handoff subordinate to Founder-approved Access Control and Greenfield Bootstrap contracts; introduces no new product semantics
parent_spec: docs/features/approved/tos-access-control.md
---

# TOS Access Control Runtime Handoff v2

## Purpose

Give a fresh Codex implementation agent one executable greenfield sequence for approved Access Control v1 without importing obsolete staff-migration or dual-auth assumptions.

The approved parent specs are authoritative. If this handoff conflicts with them, stop and follow the approved parent contract.

## Scope

Implement the canonical Access Control runtime needed for protected TOS: User/external identity, Role/Permission/RoleAssignment, Founder bootstrap, Cloudflare Access verification, authorization kernel, access-management use cases, audit, and the first Workforce authorization proof.

## Non-goals

- no StaffMember/HR migration or ownership change;
- no fake production StaffMembers;
- no generic IAM/SCIM;
- no role hierarchy or compound scopes;
- no Policy Center runtime in this branch;
- no production deployment authorization.

## Dependencies and prerequisites

Product/security contracts are already approved:

- `docs/features/approved/tos-access-control.md`;
- `docs/features/approved/tos-access-control-greenfield-bootstrap.md`.

Canonical Center identity is a separate runtime prerequisite for real `CENTER` scope relationships, but Access schema/kernel work may begin before Center runtime lands. Unsupported broader scope relationships must deny rather than guess.

## Module and ownership boundary

Implement one Access Control module inside the existing pino-core modular monolith. It owns canonical access Users, external identity mappings, Roles, Permission registry, RoleAssignments, authorization evaluation, protected Founder invariants, access-management use cases, and access-related privileged audit events.

It must not own StaffMember semantics or domain-specific contextual rules. TOS consumes private Core contracts and must not query D1 directly.

## Canonical model and contracts

Initial canonical state after successful bootstrap:

```text
User: Founder [ACTIVE, staffMemberId = null]
External Identity: Cloudflare Access -> Founder
Role: Founder [SYSTEM, PROTECTED]
Permission registry: approved integrated-v1 keys
RoleAssignment: Founder -> Founder @ GLOBAL
StaffMember: empty
```

RoleAssignment uses exactly one approved scope: `GLOBAL`, `CENTER`, `PATH`, or `RUNNING_CLASS`. `GLOBAL` has no scope ID; non-GLOBAL uses canonical IDs only.

Permission registry includes approved Access and Workforce keys from the parent spec. `access.user.manage` and `workforce.policy.manage` are GLOBAL-only. Workforce self-service requires `principal.staffMemberId == targetStaffMemberId`.

## Persistence and migration

Represent at least:

```text
users
user_external_identities
roles
permissions
role_permissions
role_assignments
```

Use canonical opaque IDs and repository conventions. Enforce unique provider subject when bound, valid scope/scope-ID semantics, referential integrity, duplicate active assignment prevention, and indexes required by authorization resolution.

Do not replace database-protected invariants with JavaScript read/check/write races.

## Founder bootstrap

Use exact initialization input:

```text
PINO_BOOTSTRAP_FOUNDER_EMAIL
```

Bootstrap is one finite D1 atomic write boundary and must be transactional, idempotent, fail-closed, and one-way as authority. After canonical bootstrap-complete state exists, changing the environment value must not transfer Founder or create another Founder automatically.

The pre-provisioned Founder external identity may initially have no provider subject. The first successfully verified Cloudflare Access JWT may atomically bind its verified `sub` only to the already-provisioned matching Founder identity. It must not auto-create a User from email.

## Access and trust boundary

Cloudflare Access is authentication; pino-core is authorization.

At the protected TOS boundary verify `Cf-Access-Jwt-Assertion` server-side for signature, configured issuer/team domain, configured application audience, and temporal validity before reading the external principal. Do not trust raw email headers, client state, route visibility, Access group names, or an unverified JWT payload.

Authenticated identities without a canonical User mapping are denied and are not auto-provisioned.

Authorization order is conceptually:

1. verified external identity -> canonical User;
2. require User ACTIVE;
3. resolve effective RoleAssignments;
4. resolve Role -> Permission grants;
5. match canonical scope/resource context;
6. invoke owning-domain contextual policy when required;
7. allow only when all required conditions prove access.

No proof means DENY.

## Lifecycle and time

User lifecycle includes ACTIVE/SUSPENDED/DISABLED according to the parent contract. Custom Role lifecycle includes ACTIVE/ARCHIVED. Founder is a protected SYSTEM role.

RoleAssignment effective-time semantics follow the approved access spec. Do not cache long-lived effective permissions in client/session tokens as canonical authority.

## Mutation safety, idempotency, and concurrency

Use existing D1 atomic batch + constraints/conditional SQL for correctness-sensitive writes. Protect:

- bootstrap idempotency;
- duplicate effective RoleAssignments;
- stale privileged edits where relevant;
- state + audit atomicity;
- last-active-Founder invariants;
- first verified provider-subject binding.

Normal mutations must deny Founder rename/archive/delete/duplicate, self-suspend, non-Founder management of Founder, and removal/suspension of the last active Founder recovery path.

## Audit and provenance

Required stable access events include:

```text
ACCESS_ROLE_CREATED
ACCESS_ROLE_UPDATED
ACCESS_ROLE_ARCHIVED
ACCESS_ROLE_ASSIGNED
ACCESS_ROLE_REMOVED
ACCESS_USER_ACTIVATED
ACCESS_USER_SUSPENDED
ACCESS_PERMISSION_REGISTRY_CHANGED when applicable
```

Suspend reason is required. Audit must not store JWTs, OTPs, secrets, or bearer credentials.

## Policy and configuration implications

Access permission/scope semantics are `INVARIANT` contracts. Cloudflare team domain/AUD and bootstrap email are deployment/bootstrap configuration, not Founder business policy. Workforce `workforce.policy.manage` protects Policy Center decisions but Access Control does not own policy payload semantics.

## Errors and observability

Authentication failure, unknown canonical User, inactive User, missing permission, scope mismatch, contextual deny, protected-Founder violation, stale conflict, and bootstrap conflict must map to stable non-secret outcomes. Preserve request/correlation context privately without leaking Access tokens or raw D1 errors.

## Required tests

Automated tests must cover at least:

- clean DB + valid bootstrap -> exactly one Founder User/role/GLOBAL assignment/pre-provisioned identity and zero StaffMembers;
- bootstrap rerun -> no duplicate or privilege drift;
- changed bootstrap env after completion -> no Founder transfer;
- missing/invalid bootstrap input on empty install -> fail closed;
- verified Founder JWT -> one-time subject bind and canonical resolution;
- verified unknown identity -> DENY/no User auto-create;
- invalid signature/issuer/audience/expired/not-yet-valid JWT -> DENY;
- suspended User denied despite valid authentication;
- permission/assignment removal takes effect without long-lived permission snapshot;
- GLOBAL and exact scoped matching behavior;
- unsupported hierarchy denies rather than guesses;
- self-service target mismatch denies;
- GLOBAL-only permission violations deny;
- protected/last-Founder guards hold under direct server calls and concurrency;
- duplicate active RoleAssignment cannot be created;
- privileged state mutation + audit are atomic;
- legacy protected bearer URL cannot authenticate after approved cutover/removal;
- no production StaffMember fixture is created by bootstrap.

## Validation commands

Run repository-standard local checks including:

```text
npm run verify
local D1 migration apply on isolated/local database
Access module unit/integration tests
TOS protected endpoint/E2E tests
```

No production migration or deployment is authorized by this handoff.

## Rollout and rollback safety

Implement and validate locally first. Verify the new Founder path in appropriate non-production Access configuration before removing the legacy protected bearer path. Inventory any separate non-TOS dependency before deletion. Do not retain a hidden privileged fallback.

## Codex stop conditions

Stop and report rather than invent behavior if:

- a parent approved invariant cannot be implemented with current module/schema boundaries;
- a legacy bearer path serves a real separately approved non-TOS dependency;
- canonical scope ownership needed by a requested slice cannot be resolved;
- D1 atomicity cannot protect a last-Founder or state+audit invariant;
- Cloudflare issuer/AUD configuration cannot be resolved for the target environment;
- implementation would require arbitrary identity auto-provisioning;
- implementation would require fake production StaffMembers.

## Definition of Done

Access runtime is locally integrated only when canonical persistence, Founder bootstrap, verified external identity resolution, authorization kernel, all approved scopes/contracts, protected access-management use cases, required audit, Workforce authorization proof, legacy-bearer regression behavior, and required automated tests pass without unresolved P0/P1 spec/security drift.

## Independent audit

Before staging/production readiness, use a fresh reviewer/agent to compare approved Access specs against code/migrations/tests and report unresolved P0/P1 drift. This handoff does not authorize production promotion.
