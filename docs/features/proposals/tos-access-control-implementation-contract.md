---
title: TOS Access Control Implementation Contract
spec_status: PROPOSED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Technical proposal subordinate to tos-access-control.md; founder approval required before implementation
surfaces: pino-team-os
related_adrs:
code_modules:
---

# TOS Access Control Implementation Contract

## Purpose

Translate the product-level Access Control proposal into a concrete handoff package for implementation agents. This document is not implementation authority until the parent feature spec is approved.

Parent proposal: `tos-access-control.md`.

## Proposed Module Boundary

Prefer one Core module boundary such as `access` or `authorization` inside the existing modular monolith. It should own:

- canonical User access identity state;
- Role and Permission registry;
- RoleAssignment state;
- effective-access evaluation primitives;
- access-management mutations;
- access-related audit emission.

Domain-specific contextual policies remain with the owning domain. For example Workforce determines whether a concrete plan/resource is in a user's authorized scope; it should call the shared authorization kernel rather than move Workforce rules into Access Control.

## Proposed Entity Contracts

### User

```ts
type AccessUserStatus = "active" | "suspended" | "disabled";

interface AccessUser {
  id: CanonicalId<"access_user">;
  staffMemberId: CanonicalId<"staff_member"> | null;
  status: AccessUserStatus;
  createdAt: string;
  updatedAt: string;
}
```

The concrete canonical ID tag may be renamed during implementation to align with existing ID conventions, but external identity-provider IDs must remain mappings.

### Role

```ts
type RoleType = "system" | "custom";
type RoleStatus = "active" | "archived";

interface AccessRole {
  id: CanonicalId<"access_role">;
  key: string;
  name: string;
  description: string | null;
  type: RoleType;
  status: RoleStatus;
  protected: boolean;
  createdAt: string;
  updatedAt: string;
}
```

### Permission

```ts
interface AccessPermission {
  key: string; // stable domain.resource.action contract
  domain: string;
  label: string;
  description: string;
  mutation: boolean;
  contextual: boolean;
}
```

Permission keys should be source-controlled registry contracts. A D1 representation may exist for joins/introspection but must not let arbitrary runtime strings silently become canonical permissions.

### RoleAssignment

```ts
type AccessScopeType = "global" | "center" | "path" | "running_class";

interface RoleAssignment {
  id: CanonicalId<"role_assignment">;
  userId: CanonicalId<"access_user">;
  roleId: CanonicalId<"access_role">;
  scopeType: AccessScopeType;
  scopeId: string | null;
  effectiveFrom: string;
  effectiveUntil: string | null;
  createdAt: string;
  createdBy: CanonicalId<"access_user">;
}
```

`scopeId` must be null for `global` and canonical for scoped resource types.

## Proposed D1 Shape

Illustrative only; Codex may adjust names to repository conventions while preserving invariants.

```sql
CREATE TABLE access_users (
  id TEXT PRIMARY KEY,
  staff_member_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('active','suspended','disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE access_roles (
  id TEXT PRIMARY KEY,
  role_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  role_type TEXT NOT NULL CHECK (role_type IN ('system','custom')),
  status TEXT NOT NULL CHECK (status IN ('active','archived')),
  protected INTEGER NOT NULL DEFAULT 0 CHECK (protected IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE access_permissions (
  permission_key TEXT PRIMARY KEY,
  domain TEXT NOT NULL,
  label TEXT NOT NULL,
  description TEXT NOT NULL,
  is_mutation INTEGER NOT NULL CHECK (is_mutation IN (0,1)),
  is_contextual INTEGER NOT NULL CHECK (is_contextual IN (0,1))
);

CREATE TABLE access_role_permissions (
  role_id TEXT NOT NULL,
  permission_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (role_id, permission_key),
  FOREIGN KEY (role_id) REFERENCES access_roles(id),
  FOREIGN KEY (permission_key) REFERENCES access_permissions(permission_key)
);

CREATE TABLE access_role_assignments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('global','center','path','running_class')),
  scope_id TEXT,
  effective_from TEXT NOT NULL,
  effective_until TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES access_users(id),
  FOREIGN KEY (role_id) REFERENCES access_roles(id),
  CHECK ((scope_type = 'global' AND scope_id IS NULL) OR (scope_type <> 'global' AND scope_id IS NOT NULL))
);

CREATE INDEX idx_access_assignments_user ON access_role_assignments(user_id, effective_from, effective_until);
CREATE INDEX idx_access_assignments_scope ON access_role_assignments(scope_type, scope_id);
```

Duplicate active/effective assignment protection may require a transaction-safe mutation invariant rather than a simple unique index because effective intervals can overlap.

## Permission Registry v0

### Access Control

- `access.user.view`
- `access.user.manage`
- `access.role.view`
- `access.role.create`
- `access.role.edit`
- `access.role.archive`
- `access.role.assign`
- `access.audit.view`

### Workforce

- `workforce.plan.view`
- `workforce.plan.edit`
- `workforce.plan.publish`
- `workforce.assignment.assign`
- `workforce.policy.manage`

### Sessions / Students

- `session.attendance.submit`
- `session.evidence.submit`
- `student.profile.view`

This list is a bootstrap registry for prototype/design work, not permission authority for domains whose detailed feature specs are not yet approved.

## Proposed Authorization Service Contract

The common API should make denial the normal result and reserve exceptions for infrastructure failures.

```ts
interface AuthorizationRequest {
  principal: { userId: string };
  permission: PermissionKey;
  target?: {
    scopeType?: AccessScopeType;
    scopeId?: string;
    resourceType?: string;
    resourceId?: string;
  };
}

interface AuthorizationDecision {
  allowed: boolean;
  reason: "allowed" | "inactive_user" | "missing_permission" | "scope_mismatch" | "context_denied";
  matchedAssignmentIds: string[];
}
```

Recommended server helper:

```ts
const decision = await authorization.evaluate(request);
if (!decision.allowed) throw forbidden(decision.reason);
```

or an equivalent `requirePermission(...)` wrapper.

## Private Core Binding Proposal

TOS should consume typed private operations rather than reach into D1 or Core persistence.

Conceptual operations:

```ts
interface FounderAccessControlPlane {
  listUsers(actor: ActorContext): Promise<AccessUserProjection[]>;
  getUser(actor: ActorContext, userId: string): Promise<AccessUserDetail>;
  listRoles(actor: ActorContext): Promise<AccessRoleProjection[]>;
  getRole(actor: ActorContext, roleId: string): Promise<AccessRoleDetail>;
  createRole(actor: ActorContext, input: CreateRoleInput): Promise<AccessRoleDetail>;
  updateRole(actor: ActorContext, roleId: string, input: UpdateRoleInput): Promise<AccessRoleDetail>;
  archiveRole(actor: ActorContext, roleId: string): Promise<void>;
  assignRole(actor: ActorContext, input: AssignRoleInput): Promise<RoleAssignment>;
  removeRoleAssignment(actor: ActorContext, assignmentId: string): Promise<void>;
  suspendUser(actor: ActorContext, userId: string): Promise<AccessUserDetail>;
  reactivateUser(actor: ActorContext, userId: string): Promise<AccessUserDetail>;
  listPermissions(actor: ActorContext): Promise<AccessPermission[]>;
  listAccessAudit(actor: ActorContext, query: AuditQuery): Promise<AuditProjection[]>;
}
```

Every operation above is itself protected by the access system. Bootstrap logic must avoid circular dependency while still protecting the last Founder-equivalent administrator.

## TOS Route / UI Contract

Prototype and eventual integrated UI reserve:

- `/founder/access` -> default Users view;
- `/founder/access?view=users&id=...`;
- `/founder/access?view=roles&id=...`;
- `/founder/access?view=permissions`;
- `/founder/access?view=audit`.

Integrated v1 may later split these into nested routes without changing product semantics.

Expected integrated UI behavior:

- Users list: read `access.user.view`.
- Role list/detail: read `access.role.view`.
- Create role: `access.role.create`.
- Edit permissions/name: `access.role.edit`.
- Archive role: `access.role.archive` plus protected-role invariant.
- Assign/remove role: `access.role.assign`.
- Suspend/reactivate User: `access.user.manage` plus last-admin invariant.
- Audit: `access.audit.view`.

## Scope Matching v1 Algorithm

Proposed baseline:

1. `global` matches any target scope.
2. Exact same scope type + scope ID matches.
3. Broader-to-descendant matching requires an owning-domain resolver using canonical relationships; Access Control must not guess hierarchy from strings.
4. If no resolver exists for a broader assignment, deny rather than infer.

This lets schema reserve Center/Path/RunningClass while integrated v1 can safely implement only the mappings it can prove.

## Cache Rules

Effective authorization may use short-lived/request-local caches, but:

- cache key must include user and relevant policy/permission version;
- role/permission/assignment mutations must invalidate or version-bump effective access;
- client sessions/JWTs must not be the canonical effective-permission cache;
- suspended/disabled status must be checked against current server authority.

Implementation may start without cross-request cache if scale does not require it.

## Bootstrap Strategy to Resolve Before Approval

Preferred direction:

- seed a protected `founder` system role;
- seed the initial permission registry;
- seed/link at least one canonical AccessUser to the current Founder identity;
- ensure a transaction-safe invariant prevents removal of the last active user who can manage access.

Do not hard-code one person's email as the permanent authorization rule. Any initial migration mapping should become explicit identity/bootstrap data, not application behavior.

## Access-management Audit Payloads

Example conceptual event:

```json
{
  "type": "ACCESS_ROLE_ASSIGNED",
  "actorId": "...",
  "targetType": "access_user",
  "targetId": "...",
  "data": {
    "roleId": "...",
    "scopeType": "global",
    "scopeId": null
  },
  "requestId": "..."
}
```

For role permission edits, record a compact before/after permission-key set or added/removed deltas sufficient for explanation.

## Required Unit Tests

Authorization kernel:

- inactive/suspended user denied before permission evaluation;
- missing permission denied;
- global assignment allows scoped target;
- exact scoped assignment allows matching target;
- scope mismatch denied;
- contextual deny overrides otherwise matched grant;
- no assignments -> denied.

Role management:

- protected system role cannot be archived;
- duplicate assignment handling is deterministic;
- archived role no longer produces effective grants according to approved lifecycle rule;
- removing last Founder-equivalent access is rejected transactionally.

## Required Integration Tests

- create custom role -> attach permissions -> assign to User -> authorization allows expected action;
- remove permission -> same authenticated session no longer succeeds;
- suspend User -> same authenticated session denied;
- role assignment outside scope -> denied;
- each successful access mutation emits one corresponding AuditEvent in the same protected transaction boundary.

## Required TOS E2E Tests

- unauthorized actor cannot open/use access-management mutation endpoints even if UI controls are manually called;
- actor with read-only access sees Users/Roles but cannot mutate;
- role builder persists allowed grants once backend is integrated;
- last-Founder protection produces a clear UI error without partial mutation;
- Audit displays resulting access changes.

## Codex Handoff Guardrails

When this spec becomes APPROVED, implementation agents must:

1. inspect current Core module/repository patterns before naming files or tables;
2. preserve the modular monolith and existing transaction/audit abstractions;
3. not migrate Staff/HR ownership merely for this feature;
4. not trust existing bearer-style staff URL tokens as privileged authorization;
5. not authorize with hard-coded role names;
6. not add public HTTP exposure for Founder access operations;
7. keep prototype mock data out of canonical persistence;
8. run migrations only in local/dev first;
9. run unit/integration/TOS E2E tests before proposing production promotion;
10. report any place where current architecture prevents the approved contract rather than silently weakening it.

## Definition of Handoff Ready

Codex implementation should begin only when:

- parent access-control spec is `APPROVED`;
- unresolved Founder decisions in the parent spec are closed;
- permission registry v1 for the first integrated domains is approved;
- prototype UX is approved or specifically marked non-blocking;
- authentication/bootstrap direction is sufficiently defined to create the first canonical User safely.
