---
title: TOS Access Control Doctrine
spec_status: PROPOSED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-directed architecture proposal for TOS authorization
surfaces: pino-team-os
related_adrs:
code_modules:
---

# TOS Access Control Doctrine

## Purpose

TOS is the internal operating surface where PINO staff perform privileged work. Access control is therefore a platform capability, not a per-feature implementation detail.

Every future TOS capability that reads or mutates non-public operational data must declare and enforce an explicit access-control contract.

## Core invariants

1. **Deny by default.** No explicit permission means no access.
2. **Permissions authorize actions; role names do not.** Application code must not authorize by job title, department, route name, client-side state, or hard-coded role-name checks.
3. **Roles are configurable permission bundles.** A role exists to group permissions for assignment and administration; it is not itself the authorization primitive.
4. **Role assignments may be scoped.** A user may hold the same or different roles at different scopes.
5. **Contextual policy may further constrain access.** A permission grant can still be denied when the target resource is outside the actor's allowed context, such as an unassigned Session.
6. **UI visibility is not authorization.** Hiding or disabling controls improves UX only; every privileged server action must authorize again on the server.
7. **Every privileged mutation is auditable.** Access-control changes and protected business mutations must emit append-only audit events with actor, target, action, request context, and outcome-relevant state.
8. **User is separate from StaffMember.** Employment identity and system-access identity are related but distinct concepts.
9. **Authentication is pluggable; authorization is canonical.** Login technology may change without changing role, permission, scope, or policy semantics.
10. **Privilege changes take effect promptly.** Long-lived authentication state must not freeze stale authorization decisions. Revocation, suspension, or role removal must invalidate effective access without waiting for a long token lifetime.

## Authorization mental model

Authorization answers four questions in order:

1. **Who is acting?** Resolve the authenticated request to a canonical `User` / principal.
2. **What action is requested?** Resolve to one canonical permission key.
3. **Where does the grant apply?** Evaluate role assignments and scope.
4. **Is this resource allowed in context?** Apply contextual policy against the target resource and current system state.

The resulting decision is `ALLOW` or `DENY`; absence, ambiguity, unsupported scope, suspended user state, or policy-evaluation failure must resolve to `DENY`.

## Roles versus employment concepts

`StaffMember` records employment/operational identity. `User` records access identity. Job titles, departments, TE/PA functions, and capability labels may inform administrative role assignment, but they are not authorization rules by themselves.

Example:

- StaffMember: Hằng
- Job/operating function: Manager
- User roles: Workforce Manager, Student Operations
- Effective permission: derived from assigned roles + scope + context policy

This prevents organizational changes from requiring authorization code changes.

## Permission naming

Canonical permission keys use:

`domain.resource.action`

Examples:

- `access.user.view`
- `access.role.create`
- `access.role.edit`
- `access.role.assign`
- `access.audit.view`
- `workforce.plan.view`
- `workforce.plan.edit`
- `workforce.plan.publish`
- `workforce.assignment.assign`
- `workforce.policy.manage`
- `session.attendance.submit`
- `session.evidence.submit`

Permission keys are stable contract identifiers. Human labels may change without changing the key.

## Reserved scope model

The first canonical scope types are reserved as:

- `GLOBAL`
- `CENTER`
- `PATH`
- `RUNNING_CLASS`

Not every scope type must be implemented in the first release. The model should support them without forcing TOS features to invent incompatible scope semantics later.

A scoped grant never bypasses a narrower contextual policy. For example, a Teacher role at `CENTER` scope may still be constrained to Sessions actually assigned to that actor for `session.attendance.submit`.

## Contextual policy

Contextual policy prevents role explosion.

Do not create roles such as `Teacher Class A`, `Teacher Class B`, or `LP Tuesday Teacher` merely to express which records an actor may operate on.

Instead:

- role grants the type of capability;
- scope limits the organizational boundary;
- context policy checks the target resource.

Example:

`Teacher` + `session.attendance.submit` + actor is assigned to target Session = `ALLOW`.

`Teacher` + `session.attendance.submit` + actor is not assigned to target Session = `DENY`.

## System Founder / break-glass protection

The access-control system must include a protected system-level Founder capability so PINO cannot accidentally lock itself out.

The implementation must prevent at minimum:

- deleting or archiving the protected system Founder role;
- removing the last active Founder-level assignment;
- suspending the last active Founder user through an ordinary role-management flow;
- editing the protected role into a state that no longer has access-control administration capability.

Exact bootstrap mechanics remain implementation detail, but the last-Founder invariant is mandatory.

## Server enforcement contract

Every privileged server action must call the canonical authorization service before executing domain behavior.

Conceptually:

```ts
authorize({
  principal,
  permission: "workforce.plan.publish",
  resource,
});
```

No feature may rely on a client check such as:

```ts
if (role === "Manager") { ... }
```

The authorization service owns permission, scope, user-state, and contextual policy evaluation. Domain modules remain responsible for their own business invariants after authorization succeeds.

## Audit contract

Access-control administration must emit append-only events for at least:

- `ACCESS_ROLE_CREATED`
- `ACCESS_ROLE_UPDATED`
- `ACCESS_ROLE_ARCHIVED`
- `ACCESS_ROLE_PERMISSION_CHANGED`
- `ACCESS_ROLE_ASSIGNED`
- `ACCESS_ROLE_REMOVED`
- `ACCESS_USER_SUSPENDED`
- `ACCESS_USER_REACTIVATED`

Audit events must capture canonical IDs and enough before/after context to explain the change without storing secrets.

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

This doctrine does not choose the final authentication provider, passwordless mechanism, SSO vendor, or session technology. Those systems must resolve to a canonical principal and must not redefine authorization semantics.

This doctrine also does not require every reserved scope or contextual policy to ship in the first implementation slice.
