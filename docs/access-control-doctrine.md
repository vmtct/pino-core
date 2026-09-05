---
title: TOS Access Control Doctrine
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved TOS authorization doctrine
surfaces: pino-team-os
related_adrs:
  - docs/adr/0040-first-party-staff-password-authentication.md
code_modules:
---

# TOS Access Control Doctrine

## Purpose

TOS is the internal operating surface where PINO staff perform privileged work. Access control is therefore a platform capability, not a per-feature implementation detail.

Every future TOS capability that reads or mutates non-public operational data must declare and enforce an explicit access-control contract.

Canonical integrated-v1 implementation authority is:

- `docs/features/approved/tos-access-control.md`
- `docs/features/approved/tos-access-control-greenfield-bootstrap.md`

The greenfield bootstrap clarification overrides only staff-migration, dual-auth, compatibility-window, and pre-existing staff-mapping assumptions in the base spec.

### Authentication amendment — 2026-09-03

ADR 0040 supersedes the Cloudflare-specific portions of this doctrine for the target architecture. Resolve first-party password sessions, optional shared-device PIN sessions, or the temporary Cloudflare cutover identity to the same canonical User before authorization. Google/Cloudflare provider identifiers are never canonical identity.

## Core invariants

1. **Deny by default.** No explicit permission means no access.
2. **Permissions authorize actions; role names do not.** Application code must not authorize by job title, department, route name, client-side state, or hard-coded role-name checks.
3. **Roles are configurable permission bundles.** A role exists to group permissions for assignment and administration; it is not itself the authorization primitive.
4. **Role assignments are scoped.** A user may hold the same or different roles at `GLOBAL`, `CENTER`, `PATH`, or `RUNNING_CLASS`.
5. **Contextual policy may further constrain access.** A permission grant can still be denied when the target resource is outside the actor's allowed context.
6. **UI visibility is not authorization.** Hiding or disabling controls improves UX only; every privileged server action must authorize again on the server.
7. **Every privileged mutation is auditable.** Access-control changes and protected business mutations must emit the required append-only audit events.
8. **User is separate from StaffMember.** Employment identity and system-access identity are related but distinct concepts.
9. **Authentication and authorization are separate.** Cloudflare Access authenticates the external identity for TOS v1; pino-core remains the canonical authorization authority.
10. **Privilege changes take effect promptly.** Long-lived authentication state must not freeze stale authorization decisions.
11. **Founder recovery is protected.** Normal mutations cannot remove, suspend, archive, rename, duplicate, or otherwise eliminate the last active protected Founder path.
12. **Legacy username bearer links are not an approved TOS authentication path.** In the greenfield v1 they are removed without a staff compatibility/dual-auth window after the canonical Founder path is verified and any separate non-TOS dependency has been inspected.

## Authorization mental model

Authorization answers four questions in order:

1. **Who is acting?** Verify Cloudflare Access identity and resolve it to a canonical `User` / principal.
2. **What action is requested?** Resolve to one canonical permission key.
3. **Where does the grant apply?** Evaluate RoleAssignments against canonical resource scope context.
4. **Is this resource allowed in context?** Apply owning-domain contextual policy.

The result is `ALLOW` or `DENY`. Absence, ambiguity, unsupported scope, suspended User state, unverified identity, missing User mapping, or failed contextual policy resolves to `DENY`.

## Roles versus employment concepts

`StaffMember` records employment/operational identity. `User` records access identity. Job titles, departments, TE/PA functions, and capability labels may inform administrative role assignment, but they are not authorization rules by themselves.

Role names must never be checked directly in protected server code.

The first greenfield Founder User may have no StaffMember link. Access Control bootstrap must not create a fake StaffMember merely to satisfy authentication.

## Permission naming

Canonical permission keys use:

`domain.resource.action`

Examples:

- `access.user.view`
- `access.user.manage`
- `access.role.create`
- `access.role.edit`
- `access.role.assign`
- `access.audit.view`
- `workforce.plan.view`
- `workforce.plan.edit`
- `workforce.plan.publish`
- `workforce.assignment.assign`
- `workforce.policy.manage`
- `workforce.availability.submit`
- `workforce.preference.submit`
- `workforce.absence.report`
- `workforce.support.request`
- `session.attendance.submit`
- `session.evidence.submit`

Permission keys are stable contract identifiers. Human labels may change without changing the key.

## Scope model

Integrated v1 ships:

- `GLOBAL`
- `CENTER`
- `PATH`
- `RUNNING_CLASS`

Each RoleAssignment carries exactly one scope. V1 has no role/scope inheritance tree and no compound scope expressions.

Scope matching uses canonical target-resource context such as `centerId`, `pathId`, and `runningClassId`; it must not infer relationships from display strings.

## Contextual policy

Contextual policy prevents role explosion.

A role grants the capability type; scope constrains the organizational/resource boundary; contextual policy checks the concrete target and current domain state.

For Workforce self-service, the default contextual rule is that the Principal's linked `staffMemberId` must equal the target StaffMember ID.

For Session actions, a permission may still require an assignment/coverage relationship to the target Session under the owning domain's approved policy.

## System Founder / break-glass protection

Founder is a protected built-in SYSTEM role.

The implementation must prevent through normal mutation:

- rename;
- archive/delete;
- duplication;
- removal of the last active Founder assignment;
- suspension/disablement of the last active Founder User;
- reduction of Founder into a state that loses recovery/access-management authority.

Every high-privilege mutation is audited.

The first-Founder bootstrap must be transactional, idempotent, fail closed on an empty installation without a valid trusted Founder identity, and must not make bootstrap configuration the permanent runtime authorization authority.

## Custom role doctrine

Custom roles may be created blank or duplicated from eligible non-Founder roles.

Duplication is a one-time permission copy, not inheritance. Custom roles are independently editable and archivable. V1 has no role hierarchy/inheritance.

## User status doctrine

`access.user.manage` is a `GLOBAL`-only permission.

It may be delegated to an appropriate custom access-admin role, but Manager/job-title semantics grant nothing automatically.

Self-suspension is denied. Suspend requires a reason. The last active Founder cannot be suspended.

## Workforce first integration slice

Workforce is the first real domain that must exercise the authorization kernel end-to-end.

Planning/admin capabilities are separate:

- `workforce.plan.view`
- `workforce.plan.edit`
- `workforce.plan.publish`
- `workforce.assignment.assign`
- `workforce.policy.manage`

Staff self-service capabilities are separate:

- `workforce.availability.submit`
- `workforce.preference.submit`
- `workforce.absence.report`
- `workforce.support.request`

`workforce.plan.edit` does not imply publish. `workforce.policy.manage` is `GLOBAL`-only. Self-service defaults to target-self contextual enforcement.

Because the initial production state has no StaffMembers, StaffMember-linked Workforce self-service may be proven with deterministic test fixtures. No fake production StaffMember seed is required or allowed merely for Access Control completion.

## Authentication doctrine

Cloudflare Access is the approved TOS authentication boundary for integrated v1. Initial login uses approved-email OTP.

TOS/server code must verify the Access identity assertion at the trusted server boundary and resolve the external identity to a canonical User. Core then evaluates current User status, RoleAssignments, permissions, scope, and context.

Cloudflare Access groups/policies/email allowlists do not become PINO authorization roles.

A successful Cloudflare Access login with no canonical User mapping is denied and must not auto-provision access.

Long-lived effective permissions must not be treated as signed authentication-token truth.

For the greenfield initial state, legacy username bearer links do not require staff migration or dual-auth compatibility. After the canonical Founder path works and code inspection confirms no separately approved non-TOS dependency, the legacy protected-TOS bearer path is removed directly in the implementation branch. The old bearer URL must then fail to authenticate protected TOS access; no hidden privileged fallback remains.

## Server enforcement contract

Every privileged server action must call the canonical authorization service before executing domain behavior.

Conceptually:

```ts
authorize({
  principal,
  permission: "workforce.plan.publish",
  resource,
  context,
});
```

No protected feature may rely on checks such as:

```ts
if (role === "Manager") { ... }
```

The authorization service owns User-state, permission, scope, and contextual-policy evaluation. Domain modules remain responsible for their own business invariants after authorization succeeds.

## Audit contract

Access-control administration must emit append-only events for at least:

- `ACCESS_ROLE_CREATED`
- `ACCESS_ROLE_UPDATED`
- `ACCESS_ROLE_ARCHIVED`
- `ACCESS_ROLE_ASSIGNED`
- `ACCESS_ROLE_REMOVED`
- `ACCESS_USER_ACTIVATED`
- `ACCESS_USER_SUSPENDED`

Required privileged Workforce mutations include at least plan publish, assignment change, and staffing-policy change audit events.

Audit captures canonical actor/target IDs and enough before/after context to explain the change without storing secrets or authentication tokens.

## Feature-spec requirement

Every new TOS feature that touches non-public data must include an `Access Control` section before implementation, covering:

- actors;
- permission keys;
- scope semantics;
- contextual rules;
- UI visibility behavior;
- server enforcement points;
- audit events;
- explicit deny cases.

A feature is not implementation-ready when this section is unresolved.

## Non-goals

- general-purpose policy DSL;
- explicit deny grants;
- role inheritance;
- compound scopes;
- organization job titles as authorization primitives;
- Cloudflare Access policy/group membership as business authorization;
- SCIM/full enterprise IAM provisioning;
- automatic User provisioning from any successful Cloudflare login;
- fake StaffMember seeding for bootstrap;
- keeping legacy username bearer links as a privileged TOS fallback.
