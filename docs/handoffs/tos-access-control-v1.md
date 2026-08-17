# Codex Handoff — TOS Access Control v1

## Authority

Implement the Founder-approved behavior in this order:

1. `docs/features/approved/tos-access-control.md`
2. `docs/features/approved/tos-access-control-greenfield-bootstrap.md`
3. `docs/access-control-doctrine.md`
4. `AGENTS.md`

The greenfield bootstrap clarification overrides only staff-migration, dual-auth, compatibility-window, and pre-existing staff-mapping assumptions in the base Access Control spec. All other approved Access Control semantics remain unchanged.

Do not reinterpret closed product decisions. If executable reality makes an approved requirement unsafe or impossible, stop and report the conflict before changing semantics.

## Greenfield premise — do not redesign

TOS currently has no production StaffMembers or canonical Access Control Users that need migration.

Therefore:

- do not migrate staff identities;
- do not create fake StaffMembers;
- do not build a dual-auth period;
- do not preserve username bearer links for staff compatibility;
- do not auto-provision any Cloudflare-authenticated email into a canonical User;
- bootstrap exactly the first Founder access identity through an explicit trusted bootstrap input;
- Founder may have `staffMemberId = null`.

Expected first canonical state:

```text
Founder User [ACTIVE]
  ├── External Identity: Cloudflare Access -> Founder User
  └── RoleAssignment: Founder @ GLOBAL

Founder Role [SYSTEM, PROTECTED]
Permission Registry [seeded]
StaffMember [empty]
```

## Repositories / ownership

Primary canonical domain/runtime owner:

- `pino-core`

Application integration surface:

- `pino-team-os`

Do not modify `pino-web` for this task unless separately instructed.

Do not deploy production as part of implementation. Production promotion requires Founder approval after integrated review.

## Required initial inspection

Before writing code:

1. inspect current pino-core module, D1 migration, repository, error, audit, and transaction conventions;
2. inspect current pino-team-os authentication/session/request boundary;
3. locate every legacy username bearer-link path and every endpoint that currently trusts it;
4. determine whether any bearer-link path serves a separately approved public/non-TOS workflow;
5. inspect the Access Control prototype and existing Workforce prototype/current code boundaries;
6. inspect Cloudflare/Wrangler configuration and current TOS custom-domain assumptions without changing production;
7. verify that there are no existing canonical Access Control production records or staff migration requirements contradicting the greenfield premise;
8. report any conflict before broad refactoring.

## Closed product decisions

Do not redesign these:

- Founder is a protected built-in SYSTEM role.
- At least one active Founder must always remain after bootstrap.
- Founder cannot be renamed, archived, deleted, duplicated, suspended as last Founder, or stripped of recovery authority through normal mutations.
- Custom roles may be blank or duplicated from eligible non-Founder roles; duplication is a one-time copy; no inheritance.
- V1 scopes are `GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS`.
- One scope per RoleAssignment; no compound expressions and no hard-coded scope hierarchy.
- `access.user.manage` is GLOBAL-only; no self-suspend.
- Workforce is the first real domain exercising the kernel.
- `workforce.plan.edit` and `workforce.plan.publish` are separate.
- `workforce.policy.manage` is GLOBAL-only.
- Workforce self-service requires target-self contextual policy.
- Cloudflare Access authenticates TOS; pino-core authorizes.
- Initial login method is approved-email OTP.
- Valid Cloudflare authentication with no canonical User mapping is DENY, not auto-provision.
- Legacy username bearer links are removed from protected TOS; no hidden privileged fallback.

## Phase A — Access Control persistence and permission registry

Add the Access Control module using existing pino-core modular-monolith conventions.

Required persistence concepts:

- users;
- user external identities;
- roles;
- permissions;
- role permissions;
- role assignments.

Use canonical opaque IDs and the existing D1 migration mechanism.

Add database invariants/indexes for:

- unique permission keys;
- role-key uniqueness where applicable;
- unique external identity mapping;
- valid scope type/scope-ID semantics;
- duplicate active RoleAssignment prevention;
- referential integrity;
- efficient effective-access lookup.

Do not encode job titles as authorization data.

## Phase B — Transactional first-Founder bootstrap

Implement protected Founder SYSTEM role semantics and an explicit first-Founder bootstrap path.

The bootstrap identity must come from trusted environment/configuration following repository conventions. A key such as `PINO_BOOTSTRAP_FOUNDER_EMAIL` is acceptable if no better established convention exists.

Bootstrap requirements:

- transactional;
- idempotent;
- fail closed when no valid first-Founder identity is supplied on an empty installation;
- exactly one canonical Founder User/mapping/assignment for the supplied identity after reruns;
- no StaffMember creation;
- Founder User may have null `staffMemberId`;
- bootstrap configuration is initialization input only, not permanent runtime authorization authority.

Changing the bootstrap config after successful initialization must not silently transfer Founder privileges.

Use existing transaction + audit abstractions so last-Founder invariants are not race-prone read/check/write logic.

## Phase C — Cloudflare Access authentication adapter

At the trusted TOS server boundary:

- verify the Cloudflare Access identity assertion;
- validate intended issuer/application/audience according to environment configuration;
- resolve the verified external identity to canonical User;
- reject unknown mapping;
- reject disabled/suspended User;
- produce the canonical Principal for authorization.

Provider-specific verification belongs in an adapter/boundary, not domain policy.

Do not use Access groups, allowlists, email addresses, route names, or legacy username strings as permission authority.

Do not automatically create a User because Cloudflare authentication succeeded.

## Phase D — Authorization kernel

Implement a typed canonical authorization contract preserving:

- Principal/User state;
- canonical permission key;
- active RoleAssignments;
- role permission membership;
- scope matching against canonical resource context;
- owning-domain contextual policy;
- ALLOW/DENY with internal diagnostic reason.

Default deny on absence, ambiguity, invalid scope, unknown identity, suspended state, or policy failure.

Do not persist effective permissions inside a long-lived authentication token/session as canonical authority.

## Phase E — Access administration UI/API

Connect the existing `/founder/access` prototype information architecture to real canonical data.

Implement protected behavior for:

- User view;
- activate/suspend with reason;
- role list/detail;
- custom role create/edit/archive/duplicate;
- role assignment/removal;
- effective-access inspection;
- audit view.

The initial real Users view is allowed to contain only the Founder User. Do not seed demo staff into production data.

Founder-protected operations must be unavailable in UI and denied server-side.

UI visibility is not authorization.

## Phase F — Workforce end-to-end authorization slice

Register and enforce:

- `workforce.plan.view`
- `workforce.plan.edit`
- `workforce.plan.publish`
- `workforce.assignment.assign`
- `workforce.policy.manage`
- `workforce.availability.submit`
- `workforce.preference.submit`
- `workforce.absence.report`
- `workforce.support.request`

Use canonical resource context for scope matching.

Self-service requires:

`principal.staffMemberId == targetStaffMemberId`

Because production currently has no staff, use explicit deterministic test fixtures for StaffMember-linked self-service tests. Do not create fake production StaffMembers simply to demonstrate the feature.

If a required canonical Workforce relationship such as Center/Path/RunningClass context is not available, stop and report instead of guessing from display strings.

Do not invent a general policy DSL.

## Phase G — Remove legacy username bearer authentication

There is no staff compatibility migration window.

After Phase C/D produce a working Founder path, inspect the located bearer-link code:

- if it is only legacy protected-TOS authentication, remove it directly in the implementation branch;
- remove privileged fallback behavior that trusts the username bearer token;
- add regression tests proving old bearer URLs cannot authenticate protected TOS;
- do not preserve a hidden bypass.

If any bearer path serves a real separately approved public/non-TOS workflow, stop and report that dependency before deleting or retaining it.

Production promotion still requires verifying Cloudflare Access + Founder recovery, but that is a deployment-safety gate, not a dual-auth phase.

## Permission registry minimum

Access Control:

- `access.user.view`
- `access.user.manage`
- `access.role.view`
- `access.role.create`
- `access.role.edit`
- `access.role.archive`
- `access.role.assign`
- `access.audit.view`

Workforce:

- `workforce.plan.view`
- `workforce.plan.edit`
- `workforce.plan.publish`
- `workforce.assignment.assign`
- `workforce.policy.manage`
- `workforce.availability.submit`
- `workforce.preference.submit`
- `workforce.absence.report`
- `workforce.support.request`

Do not introduce ad-hoc permission strings outside the canonical registry.

## Audit minimum

Access:

- `ACCESS_ROLE_CREATED`
- `ACCESS_ROLE_UPDATED`
- `ACCESS_ROLE_ARCHIVED`
- `ACCESS_ROLE_ASSIGNED`
- `ACCESS_ROLE_REMOVED`
- `ACCESS_USER_ACTIVATED`
- `ACCESS_USER_SUSPENDED`

Workforce privileged mutations:

- `WORKFORCE_PLAN_PUBLISHED`
- `WORKFORCE_ASSIGNMENT_CHANGED`
- `WORKFORCE_POLICY_CHANGED`

Audit must never contain OTPs, bearer tokens, Access JWTs/assertions, or other secrets.

## Required tests

Include unit/repository/integration coverage for at least:

- clean database + valid Founder bootstrap -> exactly one active Founder User, external mapping, protected Founder role, GLOBAL assignment;
- bootstrap rerun -> idempotent, no duplicates or privilege drift;
- empty database + missing/invalid Founder bootstrap input -> fail closed;
- Founder User with null `staffMemberId` -> Access Control administration allowed;
- bootstrap creates no StaffMember rows;
- default deny;
- direct endpoint call despite hidden UI;
- invalid/unverified Access assertion;
- valid external authentication with no User mapping -> denied and not auto-provisioned;
- suspended User;
- permission/role revocation during an existing external login;
- all four scope types plus mismatch cases;
- GLOBAL-only permission misuse;
- deterministic StaffMember fixture self-service allowed for self and denied for another StaffMember;
- duplicate RoleAssignment;
- archived custom role;
- Founder rename/archive/delete/duplicate attempts;
- last-Founder removal/suspension attempt;
- self-suspend attempt;
- custom-role duplication independence;
- edit-vs-publish separation;
- privileged mutation audit emission;
- legacy bearer URL denied after removal.

## Validation gates

Before reporting implementation complete:

- run relevant unit/integration tests;
- run lint/typecheck/build for every modified repository;
- verify migrations from a clean local/dev database;
- verify idempotent Founder bootstrap from a clean database;
- verify no route authorizes by hard-coded role name, job title, email, Access group, or legacy bearer username;
- verify unknown authenticated Access identity is denied and not auto-provisioned;
- verify no fake production StaffMember seed was introduced;
- verify no secret/token is logged or stored in audit;
- verify docs match implementation;
- report environment-dependent Cloudflare configuration explicitly.

## Stop conditions

Stop and report rather than improvising if:

- existing canonical Access Control production records or staff data contradict the greenfield premise;
- a legacy bearer path has a real public/non-TOS dependency whose behavior is not covered by an approved contract;
- Cloudflare Access verification cannot be validated with available environment/configuration;
- canonical StaffMember identity or resource relationships required for Workforce would require guessing;
- existing pino-core transaction/audit abstractions cannot preserve a required security invariant;
- implementation would require changing an approved product decision.

## Final implementation report

Report:

1. repositories/branches/commits changed;
2. migrations added;
3. canonical Access Control module/contracts;
4. first-Founder bootstrap behavior and idempotency result;
5. authentication adapter and external-identity resolution behavior;
6. permission registry and scope/context enforcement;
7. Access UI/API integration status;
8. Workforce integration slice and test-fixture strategy;
9. legacy bearer paths found and removed, or any separately approved dependency found;
10. tests/lint/typecheck/build results;
11. unresolved risks/blockers;
12. exact next step for independent GPT spec-vs-code-vs-test audit.
