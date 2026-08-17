---
title: TOS Access Control Foundation
spec_status: PROPOSED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Proposal only; founder approval required before implementation
surfaces: pino-team-os
related_adrs:
code_modules:
---

# TOS Access Control Foundation

## Intent

Establish access control as a first-class PINO platform capability for TOS so every current and future staff-facing feature can declare and enforce who may perform which action, on which resource scope, under which contextual conditions.

The design must support flexible Founder-managed roles without allowing role names, job titles, UI routes, or client-side visibility to become the real authorization boundary.

## Doctrine

TOS authorization follows these invariants:

1. **Deny by default.** No explicit permission means no access.
2. **Permissions authorize actions; role names do not.** Server code must not authorize with checks such as `role === "Manager"`.
3. **Roles are configurable permission bundles.** Founder/Admin can create, edit, archive, and assign custom roles without code changes.
4. **Role assignments may be scoped.** A user may hold the same or different roles at `GLOBAL`, `CENTER`, `PATH`, or `RUNNING_CLASS` scope.
5. **Contextual policy may further constrain access.** Permission + scope may still require resource-specific conditions such as assignment to a Session.
6. **Every privileged server action is authorized and auditable.** UI visibility is only UX; backend enforcement is mandatory.
7. **Authentication and authorization are separate.** Login resolves a Principal/User identity; authorization evaluates current effective access.
8. **User is not StaffMember.** A StaffMember is a person in PINO operations; a User is a system identity that may link to a StaffMember.
9. **Permission changes must become effective promptly.** Long-lived tokens must not carry stale effective permissions as the source of truth.
10. **The last active Founder-equivalent administrator must not be removable by accident.** Break-glass access must be structurally protected.

## Canonical Concepts

### User

A system identity that can authenticate to TOS or another protected PINO surface.

Proposed fields:

- canonical user ID;
- optional `staffMemberId` link;
- status: `ACTIVE | SUSPENDED | DISABLED`;
- created/updated timestamps;
- authentication-provider mappings remain external identity mappings, not canonical IDs.

A StaffMember may exist without a User. Suspending a User must not alter StaffMember employment history.

### Permission

The atomic authorization capability.

Naming convention:

`domain.resource.action`

Initial examples:

- `access.user.view`
- `access.user.manage`
- `access.role.view`
- `access.role.create`
- `access.role.edit`
- `access.role.archive`
- `access.role.assign`
- `access.audit.view`
- `workforce.plan.view`
- `workforce.plan.edit`
- `workforce.plan.publish`
- `workforce.assignment.assign`
- `workforce.policy.manage`
- `session.attendance.submit`
- `session.evidence.submit`
- `student.profile.view`

Permission keys are stable machine contracts. Display labels may change without changing the key.

### Role

A named bundle of permissions.

Proposed fields:

- canonical role ID;
- stable key;
- display name;
- `SYSTEM | CUSTOM` type;
- status: `ACTIVE | ARCHIVED`;
- optional description;
- timestamps.

System roles may have structural protections. Custom roles are Founder-configurable.

### Role Permission

The many-to-many grant relation between Role and Permission.

The initial model is grant-only. Explicit deny rules are intentionally excluded unless a future approved policy requires them; deny-by-default plus positive grants keeps evaluation explainable.

### Role Assignment

Assigns a Role to a User for a Scope and optional effective interval.

Proposed fields:

- assignment ID;
- user ID;
- role ID;
- scope type;
- optional scope ID;
- effective-from;
- optional effective-until;
- status;
- audit metadata.

Duplicate active assignments with identical user, role, and scope should be prevented.

### Scope

Initial reserved scope types:

- `GLOBAL`
- `CENTER`
- `PATH`
- `RUNNING_CLASS`

The schema should support these from the beginning even if the first implementation uses mostly `GLOBAL`.

Scope is not the same as contextual policy. Scope answers where a grant applies; contextual policy answers whether the actor may act on this concrete resource now.

### Principal

The authenticated request identity presented to authorization.

Minimum contract:

- `userId`;
- request/session metadata as needed for security and audit.

Principal should not embed the complete long-lived permission set as the canonical source of truth.

### Authorization Decision

A server-side evaluation result for:

- principal/user;
- permission key;
- target scope/resource;
- contextual policy inputs.

Result is `ALLOW` or `DENY`, with an internal reason suitable for audit/diagnostics but not necessarily exposed to end users.

## Authorization Evaluation Semantics

Conceptual flow:

`Request -> Authentication -> Principal -> Authorization -> Domain Action -> Audit`

Evaluation should follow this order:

1. Reject missing, disabled, or suspended User.
2. Resolve active role assignments effective at request time.
3. Resolve permissions granted by those roles.
4. Match grant scope to the requested resource scope.
5. Evaluate feature/domain contextual policies when declared.
6. Return `ALLOW` only if all required conditions pass; otherwise `DENY`.

A route, page, hidden button, job title, Staff function, or client-provided role name must never substitute for this evaluation.

## Scope Semantics

Initial hierarchy is conceptually:

`GLOBAL -> CENTER -> PATH -> RUNNING_CLASS`

A broader grant may include descendant resources only when the canonical resource relationships support that mapping. Implementations must not infer hierarchy from display names or arbitrary strings.

Examples:

- `GLOBAL` Workforce Manager may manage any center workforce plan.
- `CENTER:CANTHO` Manager may manage plans in that center only.
- `PATH:PIANO_HOUSE` Teacher grant may apply only to PianoHouse resources.
- `RUNNING_CLASS:<id>` Teacher grant applies to that recurring class and policies derived from it.

## Contextual Policy

Contextual rules prevent role explosion.

Examples:

### Attendance

A user may hold `session.attendance.submit`, but submission is allowed only when the actor is assigned to or otherwise authorized for the target Session under the approved Delivery/Workforce policy.

### Evidence

A user may hold `session.evidence.submit`, but the resource must belong to a Session/learner context the actor is currently allowed to cover.

### Workforce

`workforce.plan.publish` may require a valid grant for the plan's Center plus any additional lifecycle rule such as plan status being publishable.

Contextual policies belong to the owning domain and should call the common authorization kernel rather than defining competing access systems.

## Built-in Founder / Break-glass Protection

The system should include a protected Founder-equivalent administrative capability.

Required protections:

- at least one active User must retain full access-management authority;
- the last qualifying administrator cannot be suspended, disabled, stripped of the required role, or have that role archived through normal UI mutation;
- system/bootstrap roles cannot be deleted accidentally;
- every change to high-privilege access is audited.

Whether full access is represented by `*` or by complete permission membership is an implementation decision to be settled before APPROVED status.

## TOS Admin UX Contract

Reserve a protected Founder/Admin workspace:

- `/founder/access/users`
- `/founder/access/roles`
- `/founder/access/roles/[id]`
- `/founder/access/audit`

### Users

Shows system-access identities, linked StaffMember when present, account status, assigned roles/scopes, and effective access summary.

Founder/Admin can:

- view access state;
- assign/remove roles;
- change allowed user status operations;
- inspect effective permissions and scope sources.

### Roles

Shows system and custom roles, status, member count, and permission summary.

Founder/Admin can create and configure custom roles without code changes.

### Role Builder

Groups permissions by domain and allows explicit positive grants.

Example groups:

- Access Control
- Workforce
- Students
- Sessions
- D1 / Observation
- future domains as registered

The UI must clearly distinguish SYSTEM roles from CUSTOM roles and show when a protected role cannot be archived.

### Audit

Shows privileged access-management events and later may include filtered domain authorization/security events.

## Backend Enforcement Contract

Every privileged TOS server action must call the canonical authorization service/kernel before executing the domain action.

Conceptual API:

```ts
await authorize({
  principal,
  permission: "workforce.plan.publish",
  resource,
});
```

or an equivalent typed guard.

Client-side helpers may determine visibility or disabled states, but they are never the security boundary.

## Audit Contract

Initial access-management event types:

- `ACCESS_ROLE_CREATED`
- `ACCESS_ROLE_UPDATED`
- `ACCESS_ROLE_ARCHIVED`
- `ACCESS_ROLE_ASSIGNED`
- `ACCESS_ROLE_REMOVED`
- `ACCESS_USER_SUSPENDED`
- `ACCESS_USER_REACTIVATED`
- `ACCESS_PERMISSION_REGISTRY_CHANGED` when registry evolution requires runtime records

Each privileged mutation should preserve enough metadata to explain:

- actor;
- action;
- target;
- relevant before/after state;
- timestamp;
- request/correlation ID.

Audit must not expose secrets or bearer credentials.

## Proposed Persistence Shape

Exact D1 SQL remains implementation-detail until approval, but the intended relational shape is:

- `users`
- `roles`
- `permissions`
- `role_permissions`
- `role_assignments`

Additional mapping tables may link Users to external authentication identities and StaffMember records without replacing canonical IDs.

Required database-level invariants should include:

- unique permission key;
- unique role key where applicable;
- unique active assignment semantics;
- referential integrity;
- protection strategy for required bootstrap access;
- indexes for effective-permission resolution by user and scope.

## Permission Registry Strategy

Feature teams do not create ad-hoc permission strings inside route code.

Every protected capability must register permissions through the canonical permission registry/spec with:

- stable key;
- domain;
- display label;
- description;
- whether read or mutation capability;
- contextual-policy note when relevant.

Permission removal/rename must be treated as a migration/compatibility event, not a casual refactor.

## Feature-spec Requirement for TOS

Every new TOS feature that reads non-public data or performs protected actions must include an `Access Control` section before implementation authority is granted.

That section must specify:

- actors;
- permission keys;
- scope behavior;
- contextual resource rules;
- UI visibility behavior;
- server enforcement point;
- audit events.

A TOS feature is not complete merely because the UI works.

## Threat Model / Required Cases

Implementation and tests must cover at least:

- hidden UI action called manually through the API;
- suspended User attempting protected read/mutation;
- role removed while an existing login/session remains active;
- permission removed from a role while a session remains active;
- duplicate role assignment;
- archived custom role;
- attempted removal of the last Founder-equivalent administrator;
- scope mismatch;
- contextual-resource mismatch;
- stale permission cache;
- self-escalation attempts;
- direct mutation without audit emission;
- client-supplied role/permission claims being treated as trusted authority.

## Initial Test Matrix

At minimum:

- Founder-equivalent User with publish permission -> `workforce.plan.publish` allowed.
- Manager custom role with publish permission -> allowed in matching scope.
- Manager role without publish permission -> denied.
- Teacher manually calls publish endpoint -> denied.
- User with attendance permission assigned to Session A -> submit A allowed.
- Same User submits attendance for unrelated Session B -> denied.
- Suspended User -> protected actions denied.
- Removing a permission from Role takes effect without requiring a new long-lived permission token.
- Last Founder-equivalent access cannot be removed through normal mutation.
- Every successful access-management mutation emits an AuditEvent.

## Authentication Boundary

This proposal does not mandate a final login vendor.

Authentication may evolve through magic link, passkey, managed identity provider, Cloudflare Access, or another approved mechanism. Any mechanism must resolve to a canonical User/Principal.

Existing bearer-style staff links may remain for narrowly approved low-risk flows, but they must not define the authorization model for privileged TOS administration.

## Prototype Boundary

The first TOS Access Control UI may use mock/read-only data for Founder review.

Prototype status must be clearly labeled `PROTOTYPE / MOCK DATA` and must not create canonical Users, Roles, permissions, assignments, or D1 migrations.

The prototype is for Founder review of information architecture and workflows only.

## Proposed Definition of Done for Integrated v1

An integrated Access Control v1 is not complete until all of the following exist:

- canonical User/Role/Permission/Assignment persistence;
- permission registry;
- server authorization kernel;
- scope evaluation for implemented scope types;
- protected Founder/Admin access-management UI;
- role creation/edit/archive flow;
- role assignment/removal flow;
- User suspend/reactivate flow where approved;
- effective-access inspection;
- audit emission;
- tests covering deny-by-default and privilege-escalation cases;
- documentation and TOS contributor doctrine;
- at least one real domain feature, preferably Workforce, exercising the kernel end-to-end.

## Non-goals for v1

- Attribute-based policy language or general-purpose policy DSL.
- Explicit deny rules unless a concrete approved need appears.
- Microservices.
- Replacing Staff/HR data ownership merely to implement access control.
- Encoding organization job titles as authorization primitives.
- Full enterprise IAM provisioning/SCIM.
- Per-field permissions unless a future feature proves the need.

## Founder Decisions Still Required Before APPROVED

- exact bootstrap Founder/system-role representation;
- whether custom roles may be cloned from system roles;
- which scope types ship in integrated v1 versus remain schema-reserved;
- whether User status management is Founder-only or delegable;
- first real Workforce permission set and contextual policies;
- final authentication direction for privileged TOS access.
