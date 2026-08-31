---
title: TOS Access Control Greenfield Bootstrap
spec_status: APPROVED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Founder-approved clarification for greenfield TOS bootstrap
surfaces: pino-team-os
related_specs:
  - docs/features/approved/tos-access-control.md
---

# TOS Access Control Greenfield Bootstrap

## Authority and scope

This document is a Founder-approved clarification of `docs/features/approved/tos-access-control.md` for the initial TOS implementation.

TOS is greenfield from an access-identity perspective: there are currently no production StaffMembers or canonical Access Control Users that need to be migrated. This document therefore supersedes only the base spec's assumptions about staff-user migration, dual-auth compatibility, and pre-existing staff identity mappings. All other Access Control behavior in the base approved spec remains authoritative.

If this addendum and the base spec appear to conflict on bootstrap/migration sequencing, this addendum wins for integrated v1.

## Approved initial state

Before Access Control bootstrap:

- there are no canonical Access Control Users to migrate;
- there are no StaffMembers that must be mapped to Users;
- there are no RoleAssignments that must be preserved;
- there is no requirement for a dual-auth or compatibility window;
- no fake StaffMember records may be created merely to satisfy authentication/bootstrap.

The first canonical access identity is the Founder User.

Founder does **not** require a StaffMember record. `User.staffMemberId` may be null.

Expected first canonical state:

```text
User
└── Founder User [ACTIVE]

External Identity
└── Cloudflare Access identity -> Founder User

Role
└── Founder [SYSTEM, PROTECTED]

RoleAssignment
└── Founder User -> Founder @ GLOBAL

StaffMember
└── empty
```

## Founder bootstrap contract

The implementation must provide an explicit trusted bootstrap input for the first Founder identity. It may use an environment/configuration key following existing repository conventions (for example `PINO_BOOTSTRAP_FOUNDER_EMAIL`), but the exact configuration name is an implementation detail unless an existing convention requires otherwise.

Bootstrap must be:

- **transactional** — User, external identity mapping, Founder role/assignment, and required protected state cannot be left partially created;
- **idempotent** — rerunning initialization must not create duplicate Founder Users, external identities, roles, or assignments;
- **fail-closed** — an empty installation without a valid bootstrap Founder identity must not silently authorize an arbitrary authenticated email;
- **one-way as authority** — bootstrap configuration is initialization input, not the permanent runtime authorization source of truth.

After successful bootstrap, canonical D1 state plus verified external identity mapping owns authorization. Changing a bootstrap environment value must not silently transfer Founder privileges to another identity.

Normal last-Founder protections in the base spec apply immediately after bootstrap.

## Authentication and unknown identities

Cloudflare Access authenticates the external identity. Core resolves that identity to a canonical User.

A valid Cloudflare Access login **does not auto-provision a User** and does not grant TOS permissions by itself.

For an authenticated identity with no canonical User mapping:

```text
Cloudflare Access authentication = SUCCESS
Canonical User resolution         = NOT FOUND
TOS authorization                 = DENY
```

No Access allowlist, email address, Cloudflare group, route, or client claim may substitute for the canonical User + RoleAssignment model.

## Legacy username bearer-link removal

Because there are no production staff identities to migrate, integrated v1 does **not** require:

- dual authentication;
- migrating username bearer tokens into Users;
- preserving a compatibility period for staff;
- creating temporary staff mappings before removing the old auth path.

Implementation agent must still inspect every legacy username bearer-link path before deletion to determine whether it serves any separately approved non-TOS/public workflow.

If the bearer-link code is only a legacy protected-TOS authentication path, it should be removed directly in the implementation branch after the new Founder authentication path is working locally/in the appropriate validation environment. Do not retain a hidden privileged fallback.

If inspection discovers a real non-TOS dependency, stop and report that dependency rather than deleting or preserving it silently.

Required regression behavior after removal:

```text
legacy username bearer URL
        ↓
no canonical TOS authentication
        ↓
DENY protected TOS access
```

Production promotion still requires verification of the Cloudflare Access boundary and Founder recovery path. That is a deployment-safety gate, not a compatibility migration phase.

## Workforce implication

Workforce remains the first real domain used to prove the Access Control kernel end-to-end, but the initial production database does not need fake StaffMembers to satisfy that requirement.

Implementation may use deterministic test fixtures for StaffMember-linked self-service cases such as:

- `workforce.availability.submit`;
- `workforce.preference.submit`;
- `workforce.absence.report`;
- `workforce.support.request`.

Production self-service naturally remains unavailable for an identity until a real User is linked to a real StaffMember and receives the required permission grant.

This does not weaken the approved target-self contextual policy:

`principal.staffMemberId == targetStaffMemberId`

## Future staff onboarding boundary

Future staff onboarding must preserve the canonical distinction:

```text
StaffMember != User
```

Creating a StaffMember must not automatically imply system access unless a later approved workflow explicitly defines that behavior. Likewise, a User may exist without a StaffMember when the product requires it, as with the initial Founder bootstrap.

Future staff access requires an explicit canonical User/external-identity/RoleAssignment path. The exact onboarding UX may be specified separately; it must not reintroduce username bearer links as TOS authentication.

## Greenfield implementation sequence

For integrated v1, use this sequence:

1. add Access Control persistence and permission registry;
2. create protected Founder SYSTEM role semantics;
3. implement transactional/idempotent first-Founder bootstrap;
4. implement Cloudflare Access assertion verification at the TOS boundary;
5. resolve verified external identity -> canonical User;
6. enforce User status and canonical authorization;
7. connect `/founder/access` to real canonical data;
8. integrate/test Workforce authorization using real domain contracts and test fixtures where StaffMember data is required;
9. inspect and remove legacy protected-TOS username bearer-link auth with no dual-auth window;
10. prove old bearer URLs cannot authenticate protected TOS;
11. run independent spec-vs-code-vs-test review before production promotion.

## Additional required tests

In addition to the base Access Control test matrix:

- clean database + valid bootstrap Founder identity -> exactly one ACTIVE Founder User, one mapping, one protected Founder role, one GLOBAL Founder assignment;
- bootstrap rerun -> no duplicates and no privilege drift;
- clean database + missing/invalid bootstrap identity -> fail closed;
- valid Access identity matching bootstrap Founder -> resolves to canonical Founder User;
- valid Access identity with no User mapping -> denied and not auto-provisioned;
- Founder User with null `staffMemberId` -> Access Control administration works;
- no StaffMember rows are created by Access Control bootstrap;
- legacy protected-TOS bearer auth can be removed without staff-data migration;
- Workforce self-service policy tests use explicit StaffMember fixtures and do not seed fake production staff.

## Greenfield Definition of Done clarification

Integrated v1 does **not** require migrated staff Users or pre-populated StaffMembers.

The initial production-ready access state may legitimately contain only:

- the protected Founder User;
- its verified external identity mapping;
- the Founder SYSTEM role;
- the Founder `GLOBAL` assignment;
- the canonical permission registry.

All deny-by-default, scope, contextual policy, audit, Founder protection, and legacy-bearer-removal requirements from the base approved spec remain in force.
