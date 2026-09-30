---
title: TOS Access Control
feature_kind: FOUNDATION
spec_status: APPROVED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Founder-approved direct implementation authority
surfaces: pino-team-os
related_adrs:
  - docs/adr/0040-first-party-staff-password-authentication.md
code_modules:
---

# TOS Access Control Foundation

## Intent

Establish access control as a first-class PINO platform capability for TOS so every current and future staff-facing feature can declare and enforce who may perform which action, on which resource scope, under which contextual conditions.

This specification is Founder-approved implementation authority. Implementation must preserve the product semantics below unless a newer Founder-approved spec or accepted ADR supersedes them.

## Local staff authentication amendment — 2026-09-03

ADR 0040 is the newer Founder-approved authentication authority. First-party email + password is the target primary Staff authentication method; Staff PIN remains optional shared-device quick authentication. Cloudflare Access and provider identity mappings are transitional cutover mechanisms only and are not required in the target identity chain. Core User/Role/Permission/Scope authorization semantics remain unchanged.

## Approved Decisions

The following decisions are closed for integrated v1.

1. **Founder is a protected built-in system role.** It cannot be renamed, archived, deleted, or reduced through normal role-management flows. At least one active User must retain Founder.
2. **Custom roles may be created blank or duplicated from eligible non-Founder roles.** Duplication is a one-time copy, not inheritance. Custom roles are independently editable and archivable; v1 has no role hierarchy or role inheritance.
3. **All four scopes ship in v1:** `GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS`. Each RoleAssignment carries exactly one scope. V1 has no compound scope expressions and no hard-coded scope hierarchy.
4. **User activation/suspension requires `access.user.manage` at `GLOBAL`.** The permission is delegable to an appropriate custom access-admin role, but is not implied by Manager or any job title. Self-suspension is denied. The last active Founder cannot be suspended or indirectly stripped of recovery authority.
5. **Workforce is the first real domain exercising authorization end-to-end.** Planning/admin permissions are separated from staff self-service permissions and contextual policy.
6. **Cloudflare Access is the canonical TOS authentication boundary for v1; pino-core is the authorization authority.** Approved-email OTP is the initial login method. TOS must verify the signed Access identity server-side, resolve it to a canonical User, and then evaluate current Core authorization. Legacy username bearer links are removed as an authentication path once the replacement path is verified.

## Doctrine

TOS authorization follows these invariants:

1. **Deny by default.** No explicit permission means no access.
2. **Permissions authorize actions; role names do not.** Server code must not authorize with checks such as `role === "Manager"`.
3. **Roles are configurable permission bundles.** Roles group permissions for administration; they do not become code branches.
4. **Role assignments are scoped.** A User may hold multiple assignments at `GLOBAL`, `CENTER`, `PATH`, or `RUNNING_CLASS`.
5. **Contextual policy may further constrain access.** Permission + scope may still be denied for a concrete resource.
6. **Every privileged server action is authorized and auditable.** UI visibility is UX only; backend enforcement is mandatory.
7. **Authentication and authorization are separate.** Cloudflare Access proves an external identity; Core resolves the canonical User and authorizes the action.
8. **User is not StaffMember.** Staff employment/operational identity remains distinct from system-access identity.
9. **Permission changes take effect promptly.** Long-lived tokens must not contain the canonical effective permission set.
10. **Recovery authority is structurally protected.** Normal mutations cannot remove the last active Founder.

## Canonical Concepts

### User

A canonical system identity that can authenticate to protected PINO surfaces.

Required fields conceptually include:

- canonical User ID;
- optional `staffMemberId` link;
- status: `ACTIVE | SUSPENDED | DISABLED`;
- created/updated timestamps.

A StaffMember may exist without a User. Suspending a User must not alter StaffMember employment history.

### External Identity Mapping

Authentication-provider identities are mappings to User, never canonical User IDs.

For Cloudflare Access v1, the mapping must preserve enough stable provider identity to resolve an authenticated request without using a role name, permission claim, or legacy username bearer token as authority.

### Permission

The atomic authorization capability.

Canonical naming:

`domain.resource.action`

Permission keys are stable machine contracts. Display labels may change without changing the key.

### Role

A named bundle of permissions.

Required semantics:

- canonical role ID;
- stable key;
- display name;
- type: `SYSTEM | CUSTOM`;
- status: `ACTIVE | ARCHIVED`;
- optional description;
- timestamps.

#### Founder system role

Founder is a built-in protected SYSTEM role.

- cannot be renamed;
- cannot be archived or deleted;
- cannot be duplicated;
- represents full platform authorization;
- at least one active User must retain it.

The implementation may represent full access through explicit complete permission membership or an internal protected full-access semantic, but the Founder role must continue to authorize newly registered permissions without requiring a fragile manual recovery step.

#### Custom roles

Custom roles may be:

- created blank; or
- duplicated from an eligible non-Founder role.

Duplication copies the source role's current permission membership once. The new role has an independent ID/key and does not inherit future changes from the source.

Custom roles may be renamed, edited, and archived. If a custom role has historical assignments, normal product behavior is archive rather than destructive deletion so audit/history remains explainable.

V1 does not implement role inheritance or role hierarchy.

### Role Permission

Many-to-many positive grant relation between Role and Permission.

V1 is grant-only. Explicit deny grants are out of scope; absence of a positive grant resolves to deny.

### Role Assignment

Assigns one Role to one User at exactly one scope.

Conceptual fields:

- assignment ID;
- user ID;
- role ID;
- `scopeType`;
- `scopeId` where required;
- effective-from;
- optional effective-until;
- status;
- audit metadata.

`GLOBAL` uses no scope ID. Duplicate active assignments with the same User, Role, scope type, and scope ID must be prevented.

### Scope

Integrated v1 ships:

- `GLOBAL`
- `CENTER`
- `PATH`
- `RUNNING_CLASS`

V1 does **not** define these as an inheritance tree and does not support compound expressions such as `CENTER:X AND PATH:Y`.

Scope matching uses canonical resource context. A protected resource/action supplies relevant identifiers such as:

```ts
{
  centerId,
  pathId,
  runningClassId,
}
```

Matching semantics:

- `GLOBAL` applies regardless of the resource's center/path/class identifiers;
- `CENTER:<id>` requires the target resource context to belong to that Center;
- `PATH:<id>` requires the target resource context to belong to that Path;
- `RUNNING_CLASS:<id>` requires the target resource context to belong to that RunningClass.

Implementations must use canonical relationships/IDs and must never infer scope from labels or display strings.

### Principal

The authenticated request identity presented to authorization.

Minimum contract:

- canonical `userId`;
- request/session metadata needed for security/audit.

Principal must not embed the complete effective permission set as canonical authority.

### Authorization Decision

Server-side evaluation for:

- Principal/User;
- permission key;
- target resource context;
- contextual policy inputs.

Result is `ALLOW` or `DENY`, with an internal diagnostic reason.

## Authentication Boundary

### Canonical v1 flow

```text
Staff opens protected TOS surface
        ↓
Cloudflare Access authentication
        ↓
Signed Access identity/JWT reaches TOS
        ↓
Server verifies identity token and intended application boundary
        ↓
External identity resolves to canonical User
        ↓
User status ACTIVE?
        ↓
Core authorization: RoleAssignments + Permissions + Scope + Context
        ↓
ALLOW / DENY
```

Cloudflare Access answers **who authenticated**. It does not decide PINO business permissions.

Core must not derive roles or permissions from Cloudflare Access group names, email allowlists, UI state, or client-supplied claims.

Initial staff login method is approved-email OTP through Cloudflare Access. Authentication technology may later evolve without changing canonical User/Role/Permission/Scope semantics.

### Legacy username bearer links

Legacy username bearer links are **not part of the approved TOS authentication architecture** and must be removed as an authentication path during integrated implementation.

Required migration guard:

1. configure/prove the protected Cloudflare Access TOS boundary;
2. implement server-side Access identity verification;
3. bootstrap and verify at least one active Founder User plus required staff User mappings;
4. verify canonical User resolution and suspended-user denial;
5. smoke-test the required protected TOS workflows through the new authentication path;
6. only then remove legacy username bearer-link authentication and its privileged fallback paths;
7. test that the legacy bearer URL no longer grants protected TOS access.

Do not retain a hidden privileged bypass merely for convenience. If a narrowly scoped non-TOS public/legacy workflow still requires a separate token mechanism, it requires an explicit separate approved contract and must not authenticate privileged TOS actions.

## Authorization Evaluation Semantics

Conceptual flow:

`Request -> Authentication -> Principal -> Authorization -> Domain Action -> Audit`

Evaluation order:

1. Reject missing, disabled, or suspended User.
2. Resolve active role assignments effective at request time.
3. Resolve permissions granted by those roles, including protected Founder semantics.
4. Match each relevant assignment scope against canonical target resource context.
5. Evaluate domain contextual policies.
6. Return `ALLOW` only if all required conditions pass; otherwise `DENY`.

A route, page, hidden button, job title, Staff function, email address, Access policy, or client-provided role/permission name must never substitute for this evaluation.

## Permission Registry — Integrated v1

### Access Control

- `access.user.view`
- `access.user.manage`
- `access.role.view`
- `access.role.create`
- `access.role.edit`
- `access.role.archive`
- `access.role.assign`
- `access.audit.view`
- `access.support.impersonate`

`access.user.manage` and `access.support.impersonate` are valid only with a `GLOBAL` grant.

### Workforce admin/planning

- `workforce.plan.view`
- `workforce.plan.edit`
- `workforce.plan.publish`
- `workforce.assignment.assign`
- `workforce.policy.manage`

`workforce.policy.manage` is valid only with a `GLOBAL` grant.

`workforce.plan.edit` and `workforce.plan.publish` are intentionally separate capabilities.

### Workforce staff self-service

- `workforce.availability.submit`
- `workforce.preference.submit`
- `workforce.absence.report`
- `workforce.support.request`

For these self-service mutations, default contextual policy requires:

`principal.staffMemberId == targetStaffMemberId`

A User cannot use a self-service permission to submit another StaffMember's input. Administrative workflows that act on another staff member must use the appropriate separate admin/domain capability rather than silently impersonating self-service.

### Governed Staff support-debug exception

A narrow, explicit support-debug session is the only approved exception to the no-impersonation rule above. It is a diagnostic access-control mechanism, not a general administrative shortcut.

Required contract:

- the debugger must currently be entitled to the `BO` surface and hold `access.support.impersonate @ GLOBAL`;
- the target must be an active linked StaffMember and must not currently hold `team.bo.access` or `access.support.impersonate`;
- self-targeting is denied;
- the signed support credential expires after 15 minutes and is accepted only by TOS staff runtime boundaries;
- `VIEW` permits only `GET`/`HEAD`;
- `ACT` never broadens the target Staff User's permissions and is limited initially to audited Workforce self-service mutations that accept canonical `RequestContext`: self profile update, training lesson/assessment completion, duty acknowledgement/checkout-exception request, unscheduled check-in request, and timekeeping check-in/check-out;
- Workforce availability draft/item mutation, private-document upload, and all TOS Learning/Pinoria mutations remain denied in `ACT` until their mutation/audit contracts preserve support provenance end-to-end;
- every support-originated audited mutation retains the real debugger as audit actor and records support session id, mode, target User, and target StaffMember as support provenance;
- session start/end are append-only security audit events; end/revocation must remain possible even if debugger permission or target eligibility changes after issuance;
- BO, Staff PIN management, and other administrative surfaces never accept the support credential;
- the TOS UI must continuously disclose support mode/target and expose an explicit exit; loss of support-status verification fails closed by clearing the local support credential.

This exception does not change the contextual self-service rule: domain authorization is still evaluated as the target Staff principal, while audit provenance separately identifies the debugger.

### Existing/future protected capabilities

The registry may also include approved keys such as:

- `session.attendance.submit`
- `session.evidence.submit`
- `student.profile.view`

A key existing in the registry does not grant access by itself.

## User Status Management

Activate/suspend requires:

`access.user.manage @ GLOBAL`

Rules:

- permission is delegable through a custom role;
- Manager/job-title status alone grants nothing;
- self-suspension is denied in v1;
- last active Founder cannot be suspended;
- normal UI/API flows cannot indirectly remove the last Founder recovery path;
- suspend requires a reason;
- every status mutation is audited.

Recommended reason taxonomy may include employment exit, temporary access hold, security concern, duplicate account, and other with human-entered detail.

## Workforce Contextual Policy

Workforce is the first domain proving the access-control kernel end-to-end.

Examples:

- `workforce.plan.edit @ CENTER:CANTHO` may edit only plans whose canonical resource context belongs to that Center.
- `workforce.plan.publish` requires a matching grant and the Workforce domain must still enforce plan lifecycle/publishability invariants.
- `workforce.policy.manage` requires `GLOBAL`.
- self-service permissions require the target StaffMember to be the Principal's linked StaffMember.

Authorization does not replace Workforce domain rules; it gates whether the actor may attempt the domain action.

## Founder / Break-glass Protection

The system must prevent through normal mutation:

- renaming, archiving, or deleting Founder;
- duplicating Founder;
- removing the last active Founder assignment;
- suspending/disabled-state transition of the last active Founder User;
- editing Founder into a role that loses full access-management/recovery authority.

Every high-privilege change is audited.

## TOS Admin UX Contract

Protected Founder/Admin workspace:

- `/founder/access/users`
- `/founder/access/roles`
- `/founder/access/roles/[id]`
- `/founder/access/audit`

### Users

Show canonical User, optional linked StaffMember, account status, assignments/scopes, and effective-access explanation.

Authorized admins can assign/remove roles, activate/suspend Users, and inspect access sources.

### Roles

Show SYSTEM/CUSTOM distinction, role status, permission summary, and assignments/member count.

Custom roles support create, edit, archive, and eligible Duplicate Role.

Founder displays as protected and does not expose rename/archive/delete/duplicate actions.

### Role Builder

Group canonical permissions by domain. UI may hide/disable unavailable actions for clarity, but backend authorization remains mandatory.

### Audit

Show security/access administration history with actor, target, event, relevant before/after state, timestamp, and request/correlation context.

## Backend Enforcement Contract

Every privileged TOS server action must invoke the canonical authorization kernel before executing domain behavior.

Conceptual typed contract:

```ts
await authorize({
  principal,
  permission: "workforce.plan.publish",
  resource: {
    centerId,
    pathId,
    runningClassId,
    resourceType,
    resourceId,
  },
  context,
});
```

The implementation may refine types, but it must preserve explicit principal + permission + canonical resource context + contextual-policy evaluation.

Client-side helpers may explain visibility/disabled state only. They are never sufficient enforcement.

## Persistence Contract

Integrated v1 requires relational persistence for at least:

- `users`
- `user_external_identities`
- `roles`
- `permissions`
- `role_permissions`
- `role_assignments`

The implementation must use canonical opaque IDs and existing pino-core persistence/transaction conventions.

Database-level invariants must cover:

- unique permission key;
- unique role key where applicable;
- unique external identity mapping for the configured provider identity;
- valid scope type/scope ID semantics;
- duplicate active RoleAssignment prevention;
- referential integrity;
- indexes required for effective-access resolution;
- protected bootstrap/recovery behavior where an invariant can be safely enforced transactionally.

High-privilege multi-record changes must use the existing transactional + audit model rather than read/check/write sequences that permit race-condition lockout.

## Permission Registry Strategy

Feature code must not invent ad-hoc permission strings in routes.

Each protected capability is registered canonically with:

- stable key;
- domain;
- display label;
- description;
- read/mutation classification;
- permitted scope constraints where special (for example GLOBAL-only);
- contextual-policy note where relevant.

Permission rename/removal is a compatibility/migration event, not a casual refactor.

## Audit Contract

Required access-management event types include:

- `ACCESS_ROLE_CREATED`
- `ACCESS_ROLE_UPDATED`
- `ACCESS_ROLE_ARCHIVED`
- `ACCESS_ROLE_ASSIGNED`
- `ACCESS_ROLE_REMOVED`
- `ACCESS_USER_ACTIVATED`
- `ACCESS_USER_SUSPENDED`
- `ACCESS_PERMISSION_REGISTRY_CHANGED` when applicable

Required Workforce privileged events include at least:

- `WORKFORCE_PLAN_PUBLISHED`
- `WORKFORCE_ASSIGNMENT_CHANGED`
- `WORKFORCE_POLICY_CHANGED`

Access/security audit preserves enough metadata to explain:

- actor User;
- event/action;
- target;
- relevant before/after state;
- reason where required;
- timestamp;
- request/correlation ID.

Audit must not store OTPs, bearer credentials, signed authentication tokens, or other secrets.

Normal staff self-service domain history does not automatically need to become privileged security audit merely because the action was authorized; the owning domain may retain its normal history requirements separately.

## Feature-spec Requirement for TOS

Every new TOS feature that reads non-public data or performs a protected action must include an `Access Control` section before implementation authority is granted, specifying:

- actors;
- canonical permission keys;
- scope behavior;
- contextual rules;
- UI visibility behavior;
- server enforcement point;
- audit events;
- explicit deny cases.

A TOS feature is not complete merely because its UI works.

## Threat Model / Required Deny Cases

Implementation and tests must cover at least:

- hidden UI action called directly through the API;
- unauthenticated request reaching the protected application boundary;
- invalid/unverified Access identity assertion;
- authenticated external identity with no canonical User mapping;
- suspended User attempting protected read/mutation;
- role removed while an existing Access login remains active;
- permission removed from a role while a login remains active;
- duplicate role assignment;
- archived custom role;
- attempted rename/archive/delete/duplicate of Founder;
- attempted removal or suspension of the last active Founder;
- self-suspension;
- `access.user.manage` or `workforce.policy.manage` used outside GLOBAL;
- scope mismatch for CENTER/PATH/RUNNING_CLASS;
- contextual self-service mismatch;
- support debugger missing current BO entitlement;
- support target is self, inactive, BO-entitled, or support-capable;
- expired/tampered/revoked support credential;
- VIEW mutation or ACT mutation outside the audited Workforce allowlist;
- support credential presented to BO/PIN or TOS Learning mutation paths;
- stale permission cache;
- self-escalation through role assignment/edit;
- direct privileged mutation without audit emission;
- client-supplied role/permission/Access-group claims treated as authorization authority;
- legacy username bearer URL attempting to access protected TOS after migration.

## Integrated v1 Test Matrix

At minimum:

- Founder User -> protected access-management action allowed.
- Last Founder rename/archive/delete/duplicate/suspend/removal attempts -> denied.
- Custom role created blank -> independent editable role.
- Eligible role duplicated -> permissions copied once; later source edits do not alter duplicate.
- Manager custom role with `workforce.plan.edit @ CENTER:CANTHO` -> matching Center allowed, other Center denied.
- Role with `workforce.plan.edit` but not `workforce.plan.publish` -> edit allowed, publish denied.
- `workforce.policy.manage @ GLOBAL` -> allowed; same permission at non-GLOBAL -> denied.
- Staff User submits own availability/preference/absence/support -> allowed when granted.
- Same User targets another StaffMember through self-service endpoint -> denied.
- User with `access.user.manage @ GLOBAL` activates/suspends another eligible User -> allowed and audited.
- Same User attempts self-suspend -> denied.
- Suspended User with otherwise valid Cloudflare Access authentication -> Core protected actions denied.
- Permission/role removal takes effect without requiring expiry of a long-lived effective-permission token.
- Unverified Access assertion -> denied.
- Valid authenticated identity without canonical User mapping -> denied.
- Legacy username bearer link -> cannot authenticate protected TOS after cutover.
- Every successful access-management mutation emits the required AuditEvent.
- Required privileged Workforce mutations emit their required audit events.

## Implementation Sequence / Migration Safety

implementation should proceed in a sequence that never relies on a temporary security bypass:

1. add canonical Access Control persistence and migrations in pino-core;
2. add permission registry and protected Founder bootstrap strategy;
3. add Cloudflare Access identity verification adapter at the TOS authentication boundary;
4. add external identity -> canonical User resolution;
5. add canonical authorization kernel and scope/context evaluation;
6. seed/bootstrap at least one active Founder User safely;
7. integrate protected Access Control administration APIs/UI;
8. integrate Workforce as the first real domain enforcement slice;
9. run local integrated tests including direct endpoint deny cases;
10. configure/verify non-production Cloudflare Access boundary where deployment validation is required;
11. verify required staff identity mappings and Founder recovery path;
12. cut protected TOS flows to the new authentication path;
13. remove legacy username bearer-link authentication and privileged fallback code;
14. prove old bearer URLs no longer authenticate TOS;
15. run independent spec-vs-code-vs-test review before production promotion.

Production deployment is not authorized merely by this spec. Normal validation/review/promotion gates still apply.

## Definition of Done — Integrated v1

Integrated Access Control v1 is complete only when all of the following exist and pass:

- canonical User/external identity/Role/Permission/Assignment persistence;
- protected Founder bootstrap and last-Founder invariants;
- permission registry;
- server-side Cloudflare Access identity verification boundary;
- canonical User resolution and User-status enforcement;
- authorization kernel;
- all four v1 scopes;
- contextual-policy mechanism;
- protected `/founder/access` real-data UI;
- custom role create/edit/archive/duplicate behavior;
- role assignment/removal;
- User activate/suspend with GLOBAL-only `access.user.manage`;
- effective-access inspection;
- access/security audit;
- Workforce permissions/context enforcement end-to-end;
- required tests for deny-by-default and privilege escalation;
- TOS contributor/agent doctrine updated;
- legacy username bearer authentication removed from protected TOS;
- old bearer URL regression test proves no protected access;
- documentation matches executable behavior;
- independent review finds no unresolved P0/P1 security/spec drift.

## Non-goals for v1

- General-purpose policy DSL.
- Explicit deny grants.
- Role inheritance/hierarchy.
- Compound scope expressions.
- Microservices.
- Replacing Staff/HR ownership merely to implement access control.
- Encoding organization job titles as authorization primitives.
- Full enterprise IAM provisioning/SCIM.
- Per-field permissions unless a later approved feature proves the need.
- Treating Cloudflare Access policies/groups as PINO business authorization.
