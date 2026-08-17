---
title: TOS Access Control Runtime Handoff v2
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_CODEX
canonical_repo: pino-core
authority: Technical implementation handoff subordinate to Founder-approved Access Control and Greenfield Bootstrap contracts; introduces no new product semantics
surfaces:
  - pino-core
  - pino-team-os
related_specs:
  - docs/features/approved/tos-access-control.md
  - docs/features/approved/tos-access-control-greenfield-bootstrap.md
---

# TOS Access Control Runtime Handoff v2

## Purpose

Give a fresh Codex implementation agent one executable sequence for the approved greenfield Access Control v1 without importing obsolete assumptions from the earlier pre-greenfield implementation proposal.

Implementation authority remains the two approved parent specs. If this handoff conflicts with either parent, stop and follow the approved parent contract rather than weakening it.

## Current-state assumptions

Treat the system as greenfield for workforce/access identity:

```text
Production StaffMembers     = empty
Canonical Access Users      = not yet initialized
Staff identity migration    = none
Dual-auth compatibility     = none
Legacy staff bearer mapping = do not preserve
```

The first canonical access identity is Founder. Founder does not require a StaffMember link.

Do not seed fake StaffMembers into production. Workforce self-service coverage uses test/local fixtures until real staff exist.

## Target initial canonical state

After successful bootstrap:

```text
User
└── Founder [ACTIVE, staffMemberId = null]

UserExternalIdentity
└── Cloudflare Access -> Founder

Role
└── Founder [SYSTEM, PROTECTED]

Permission registry
└── approved integrated-v1 permission keys

RoleAssignment
└── Founder -> Founder @ GLOBAL

StaffMember
└── empty
```

## Module boundary

Implement one Access Control module inside the existing modular monolith. It owns:

- User access identity;
- external identity mappings/provisions;
- Role;
- Permission registry persistence/introspection;
- RolePermission;
- RoleAssignment;
- authorization evaluation;
- access-management application use cases;
- protected Founder/recovery invariants;
- access-related privileged audit events.

It must not own StaffMember/HR semantics. Domain contextual rules remain with the owning domain and are invoked through explicit contracts.

Do not let TOS query D1 directly.

## Canonical persistence

Use repository naming/conventions, but integrated v1 must represent at least:

```text
users
user_external_identities
roles
permissions
role_permissions
role_assignments
```

Recommended user fields:

```text
id
staff_member_id nullable
status ACTIVE | SUSPENDED | DISABLED
created_at
updated_at
revision where stale-write protection is needed
```

Recommended external identity fields:

```text
id
user_id
provider = CLOUDFLARE_ACCESS
provider_subject nullable only while an explicitly provisioned bootstrap identity awaits first verified bind
normalized_email
bound_at nullable
created_at
updated_at
```

Rules:

- `(provider, provider_subject)` is unique when subject is present;
- bootstrap provision email must not become a general auto-provision rule;
- after subject binding, the subject mapping is the primary external identity key; email remains verified metadata/recovery/admin context, not a role/permission source;
- an authenticated unknown subject/email does not create a User automatically.

Recommended Role semantics:

```text
id
key
name
SYSTEM | CUSTOM
ACTIVE | ARCHIVED
protected boolean
```

Founder is a protected SYSTEM role. Normal flows cannot rename/archive/delete/duplicate it.

RoleAssignment carries exactly one approved scope:

```text
GLOBAL
CENTER:<canonical id>
PATH:<canonical id>
RUNNING_CLASS:<canonical id>
```

GLOBAL requires null scope ID; non-GLOBAL requires a canonical ID. Do not infer scope identity from labels.

Prevent duplicate simultaneously effective assignments for the same User/Role/scope.

## Permission registry

Seed/register only approved permission contracts. Integrated v1 includes:

### Access

```text
access.user.view
access.user.manage
access.role.view
access.role.create
access.role.edit
access.role.archive
access.role.assign
access.audit.view
```

`access.user.manage` is GLOBAL-only.

### Workforce admin/planning

```text
workforce.plan.view
workforce.plan.edit
workforce.plan.publish
workforce.assignment.assign
workforce.policy.manage
```

`workforce.policy.manage` is GLOBAL-only.

### Workforce self-service

```text
workforce.availability.submit
workforce.preference.submit
workforce.absence.report
workforce.support.request
```

Self-service context requires:

```text
principal.staffMemberId == targetStaffMemberId
```

Do not invent `workforce.policy.view` in integrated v1. Policy Center v1 can initially use the approved manage permission for protected Workforce policy reads/writes until Access is explicitly extended.

Permission keys are source-controlled contracts; arbitrary route strings do not become canonical permissions.

## Founder bootstrap — exact v1 contract

Use deployment/bootstrap configuration:

```text
PINO_BOOTSTRAP_FOUNDER_EMAIL
```

This value is initialization input only.

Bootstrap must be one finite D1 atomic write boundary consistent with ADR 0003 and must be:

- transactional;
- idempotent;
- fail-closed;
- one-way as authority.

The bootstrap command creates or verifies, without duplication:

```text
Founder User
Founder protected SYSTEM Role
approved Permission registry
Founder full-access role semantics / permission membership as chosen by approved implementation
Founder GLOBAL RoleAssignment
Cloudflare Access identity provision for the configured Founder email
bootstrap-completed canonical marker/state
required audit/bootstrap provenance where applicable
```

After bootstrap-completed state exists, changing `PINO_BOOTSTRAP_FOUNDER_EMAIL` must never transfer Founder or create a second Founder automatically. Canonical D1 state is authority.

### First verified Cloudflare subject bind

The bootstrap environment knows Founder email before the first Access JWT subject is observed. Therefore v1 may create an explicit pre-provisioned external identity row whose provider subject is initially unbound.

On the first successfully verified Cloudflare Access JWT:

1. validate signature, issuer, application audience, expiration/not-before and token type as appropriate;
2. read verified `sub` and verified email claims;
3. first try exact `(provider, subject)` resolution;
4. if not found, allow subject binding only when a pre-existing unbound external-identity provision matches the verified normalized Founder email;
5. bind that `sub` to the already-existing canonical Founder User atomically and idempotently;
6. never create a new User from the email at this stage;
7. later unknown identities remain DENY/no auto-provision.

A changed bootstrap environment after initialization must not participate in this binding decision.

## Cloudflare Access authentication adapter

At the protected TOS boundary, verify the `Cf-Access-Jwt-Assertion` application token server-side. Do not trust raw email headers, client state, route visibility, Cloudflare group names, or an unverified JWT payload.

The adapter must verify at least:

```text
signature against Cloudflare Access account JWKS
issuer == configured Access team domain
aud contains configured TOS Access application AUD
exp / nbf temporal validity
expected application-token shape/type
```

Then produce a narrow authenticated external principal such as:

```text
provider: CLOUDFLARE_ACCESS
subject
verifiedEmail
request/security metadata
```

It must not embed PINO roles/permissions from the token.

Use a maintained JWT/JWKS library appropriate for Workers (Cloudflare documentation currently demonstrates `jose`); inspect current dependencies first and add the smallest justified dependency rather than implementing JWT cryptography manually.

Authentication failure and unknown canonical User are different internal reasons but both fail closed for protected TOS access.

## Canonical authorization kernel

Conceptual API:

```ts
authorize({
  principal,
  permission,
  resource: {
    centerId?,
    pathId?,
    runningClassId?,
    resourceType?,
    resourceId?,
  },
  context,
}) -> ALLOW | DENY
```

Evaluation order:

1. resolve canonical User from verified external identity;
2. require User ACTIVE;
3. resolve active RoleAssignments effective now;
4. resolve Role -> Permission grants, including protected Founder full-access semantics;
5. match assignment scope to canonical resource context;
6. invoke owning-domain contextual policy where applicable;
7. allow only when every required condition passes.

No assignment/grant/context proof -> DENY.

Do not authorize by role display name or job title.

Do not store a long-lived effective permission snapshot in a JWT/session as canonical authority. Request-local/short-lived caching is allowed only if revocation/suspension/permission changes remain prompt and correct.

## Founder protection / recovery invariants

Normal mutations must deny:

- rename/archive/delete/duplicate Founder role;
- self-suspend;
- suspend/reactivate another Founder by a non-Founder;
- remove the last active Founder assignment;
- suspend/disable the last active Founder User;
- edit protected Founder semantics into reduced recovery authority;
- self-escalation through role creation/edit/assignment without the required canonical permissions.

Every privileged mutation is server-authorized and audited.

## Access management use cases

Implement private Core application operations needed by the accepted TOS prototype:

```text
list/get Users
list/get Roles
list Permissions
create Custom Role blank
create Custom Role by duplicating eligible non-Founder role
update Custom Role name/description/permissions
archive Custom Role
assign Role to User at one Scope
remove RoleAssignment
activate User
suspend User with required reason
list Access audit
explain effective access sufficiently for TOS
```

No hard delete for historically assigned custom roles; archive is the normal lifecycle.

Role duplication is one-time copy, never inheritance.

## Mutation safety / audit

Use existing Core D1 atomic batch + AuditRepository patterns. Do not use unsafe JavaScript read/check/write as the final guard for last-Founder, duplicate assignment, stale edit, or state+audit correctness.

Required stable events include:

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

User suspend reason is required. Audit must not store JWTs, OTPs, secrets, or bearer credentials.

## Local development adapter

A local-development identity adapter may exist only in LOCAL mode and must be visibly non-production. It may expose a deterministic actor selector for local tests/prototypes, but:

- production/staging code path must not silently accept it;
- local actor identities resolve through canonical User/RoleAssignment state, not hard-coded effective permissions;
- no hidden `allow all` bypass may ship.

## Legacy bearer removal

There is no staff migration/compatibility phase.

After the new Founder authentication path works in local/integration validation:

1. inventory all legacy username/bearer protected-TOS entry points;
2. determine whether any separately approved non-TOS/public workflow still depends on them;
3. if a real separate dependency exists, stop and report it;
4. otherwise remove the protected-TOS legacy bearer path directly;
5. do not retain a hidden fallback;
6. regression-test that the old bearer URL cannot authenticate protected TOS.

Do not remove the old path before the new Founder path is proven locally/in the appropriate validation environment.

## Implementation slices

Execute in this order and keep each slice testable:

```text
1  Schema + canonical permission registry
2  Founder protected role + greenfield bootstrap
3  Cloudflare Access JWT verification adapter
4  External identity -> canonical User resolution + first subject bind
5  Authorization kernel + GLOBAL exact-scope behavior
6  CENTER/PATH/RUNNING_CLASS resolvers through canonical contracts where available
7  Access-management private Core use cases + audit
8  TOS /founder/access mock -> real Core integration
9  Workforce authorization proof with deterministic StaffMember fixtures only
10 legacy protected bearer inventory/removal + deny regression
11 independent spec/code/test audit
12 local integrated -> non-production Access verification -> production promotion gate
```

Do not implement Policy Center runtime in this Access branch. Access is only a prerequisite that Policy Center will consume later.

## Required test gates

At minimum, automated tests must prove:

- clean DB + valid bootstrap email -> exactly one ACTIVE Founder User, one protected Founder role, one GLOBAL Founder assignment, one pre-provisioned Access identity, no StaffMembers;
- bootstrap rerun -> no duplicates/privilege drift;
- changed bootstrap env after completed bootstrap -> no Founder transfer/second Founder auto-create;
- missing/invalid bootstrap input on empty installation -> fail closed;
- verified Founder JWT -> pre-provisioned identity subject binds once and resolves Founder;
- verified unknown JWT -> denied, no User auto-created;
- invalid signature/issuer/audience/expired/not-yet-valid Access JWT -> denied;
- suspended User denied despite otherwise valid Access authentication;
- role/permission removal takes effect without waiting for long-lived permission claims;
- GLOBAL grant matches protected scoped resources;
- exact scoped grant matches only canonical target;
- unsupported/broader scope relationship denies rather than guessing;
- self-service target mismatch denies;
- `access.user.manage` and `workforce.policy.manage` at non-GLOBAL deny;
- protected Founder mutation guards hold under direct API calls;
- last-Founder protections are transaction-safe;
- custom role duplication is copy-once/no inheritance;
- duplicate active RoleAssignment cannot be created;
- access mutation + required audit are atomic;
- successful suspend requires reason and emits `ACCESS_USER_SUSPENDED`;
- legacy bearer URL loses protected access after removal;
- no production StaffMember fixture is created by bootstrap.

## Validation commands

Before proposing integration/promotion, run repository-standard checks:

```text
npm run verify
local D1 migration apply on isolated/local database
Access module unit tests
D1 integration tests
TOS protected endpoint/E2E tests
```

No production migration or deployment is authorized by this handoff.

## Stop conditions for Codex

Stop and report rather than invent behavior if:

- current schema/module boundaries make a parent approved invariant impossible;
- a legacy bearer path serves a real separately approved non-TOS dependency;
- canonical scope ownership required for CENTER/PATH/RUNNING_CLASS cannot be resolved;
- D1 atomicity cannot protect a last-Founder or audit invariant with the existing transaction model;
- Cloudflare Access application issuer/AUD configuration cannot be resolved for the target environment;
- implementation would require auto-provisioning arbitrary authenticated users;
- implementation would require creating fake production StaffMembers.

## Handoff readiness

This handoff is `READY_FOR_CODEX` because the parent Access Control and Greenfield Bootstrap contracts are Founder-approved and the initial-state ambiguity is closed.

Runtime implementation is still `NOT_STARTED` until Codex/local implementation is explicitly launched. Production remains unchanged.
