# Codex Handoff — TOS Access Control v1

## Authority

Implement the Founder-approved behavior in:

- `docs/features/approved/tos-access-control.md`
- `docs/access-control-doctrine.md`
- `AGENTS.md`

Do not reinterpret closed product decisions. If executable reality makes an approved requirement unsafe or impossible, stop and report the conflict before changing semantics.

## Repositories / ownership

Primary canonical domain/runtime owner:

- `pino-core`

Application integration surface:

- `pino-team-os`

Do not modify `pino-web` for this task unless an explicit separate instruction is given.

Do not deploy production as part of implementation unless explicitly authorized after integrated review.

## Required initial inspection

Before writing code:

1. inspect current pino-core module/persistence/migration/error/audit/transaction conventions;
2. inspect current pino-team-os authentication/session/request boundary;
3. locate every legacy username bearer-link authentication path and every privileged endpoint that depends on it;
4. inspect existing Workforce prototype/current implementation boundaries and identify the smallest real end-to-end enforcement slice;
5. inspect Cloudflare/Wrangler configuration and current custom-domain/auth assumptions without changing production;
6. report any conflict between current code and the approved spec before broad refactoring.

## Closed product decisions

Do not ask Codex to redesign these:

- Founder is protected built-in SYSTEM role.
- Custom roles: blank or duplicate eligible non-Founder role; one-time copy; no inheritance.
- V1 scopes: `GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS`; one scope per RoleAssignment; no compound expressions/hierarchy.
- `access.user.manage` is GLOBAL-only; no self-suspend; last Founder protected.
- Workforce is first real authorization integration slice.
- `workforce.plan.edit` and `workforce.plan.publish` are separate.
- `workforce.policy.manage` is GLOBAL-only.
- Workforce self-service requires target-self contextual policy.
- Cloudflare Access authenticates TOS; pino-core authorizes.
- Initial login method: approved-email OTP.
- Legacy username bearer links are removed after replacement verification; no hidden privileged fallback.

## Implementation phases

### Phase A — Core persistence and registry

Add the Access Control module using existing pino-core modular-monolith conventions.

Required persistence concepts:

- users
- user external identities
- roles
- permissions
- role permissions
- role assignments

Use canonical opaque IDs and the established D1 migration mechanism.

Add database constraints/indexes for permission/role uniqueness, identity mapping uniqueness, valid assignment semantics, and effective-access lookup.

Do not encode job titles as authorization data.

### Phase B — Founder bootstrap and protected invariants

Implement the Founder SYSTEM role and bootstrap path.

The implementation must guarantee a recoverable active Founder and prevent normal mutation of the last active Founder path.

High-privilege changes must use the established transaction + audit model so last-Founder checks are not race-prone read/check/write logic.

### Phase C — Authentication adapter

At the trusted TOS server boundary:

- verify the Cloudflare Access identity assertion;
- validate the intended Access application/issuer/audience according to the configured environment;
- resolve external identity to canonical User;
- reject missing mapping, disabled User, or suspended User;
- produce the canonical Principal used by Core authorization.

Do not use Cloudflare Access groups, email allowlists, or legacy username strings as role/permission authority.

Keep provider-specific verification in an adapter/boundary rather than coupling domain policy directly to Cloudflare APIs.

### Phase D — Authorization kernel

Implement the canonical typed authorization contract preserving:

- Principal/User state;
- permission key;
- active RoleAssignments;
- permission membership;
- scope matching against canonical resource context;
- owning-domain contextual policy;
- ALLOW/DENY with internal diagnostic reason.

Default deny on absence/ambiguity/failure.

Do not make effective permissions a long-lived authentication-token source of truth.

### Phase E — Access administration API/UI integration

Connect the existing `/founder/access` prototype information architecture to real canonical data.

Implement protected actions for:

- User view;
- activate/suspend with reason;
- role list/detail;
- custom role create/edit/archive/duplicate;
- role assignment/removal;
- effective-access inspection;
- audit view.

Founder protected actions remain unavailable in UI and denied server-side.

UI visibility is not sufficient enforcement.

### Phase F — Workforce end-to-end slice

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

Use target-self contextual policy for staff self-service.

Do not invent a general policy DSL.

### Phase G — Legacy bearer removal

Do not begin by deleting the existing auth path.

First prove the replacement path locally/in the appropriate non-production validation environment:

- verified Access identity -> canonical User;
- active Founder recovery works;
- required staff User mappings exist;
- suspended User is denied despite successful external authentication;
- Access Control admin flows work;
- selected Workforce flow authorizes correctly.

Then remove legacy username bearer-link authentication and any privileged fallback path.

Add a regression test proving the old bearer URL no longer authenticates protected TOS access.

If a separate low-risk non-TOS token flow still exists, leave it only if it has its own explicit contract; do not preserve it as a TOS bypass.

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

- ACCESS_ROLE_CREATED
- ACCESS_ROLE_UPDATED
- ACCESS_ROLE_ARCHIVED
- ACCESS_ROLE_ASSIGNED
- ACCESS_ROLE_REMOVED
- ACCESS_USER_ACTIVATED
- ACCESS_USER_SUSPENDED

Workforce privileged mutations:

- WORKFORCE_PLAN_PUBLISHED
- WORKFORCE_ASSIGNMENT_CHANGED
- WORKFORCE_POLICY_CHANGED

Audit must never contain OTPs, bearer tokens, Access JWTs/assertions, or other secrets.

## Required tests

In addition to unit/repository tests, include integration tests for:

- default deny;
- direct endpoint call despite hidden UI;
- invalid/unverified Access assertion;
- valid external authentication with no User mapping;
- suspended User;
- permission/role revocation during an existing login;
- all four scope types including mismatch cases;
- GLOBAL-only permission misuse;
- staff self-service targeting another StaffMember;
- duplicate RoleAssignment;
- archived custom role;
- Founder rename/archive/delete/duplicate attempts;
- last-Founder removal/suspension attempt;
- self-suspend attempt;
- custom-role duplication independence;
- edit-vs-publish separation;
- privileged mutation audit emission;
- legacy bearer URL denied after cutover.

## Validation gates

Before reporting implementation complete:

- run relevant unit/integration tests;
- run lint/typecheck/build for every modified repository;
- verify migrations from a clean local/dev database path;
- verify no route authorizes by hard-coded role name/job title/email/Access group;
- verify no secret/token is logged or stored in audit;
- verify docs match implementation;
- report any remaining TODO or environment-dependent Cloudflare configuration explicitly.

## Stop conditions

Stop and report rather than improvising if:

- current production authentication behavior cannot be removed without an unapproved public/non-TOS dependency;
- Cloudflare Access verification cannot be validated with available environment/configuration;
- canonical StaffMember identity needed for Workforce self-service is not resolvable;
- existing pino-core transaction/audit abstractions cannot preserve a required security invariant;
- a required scope relationship is absent from canonical domain data and would require guessing from display strings;
- implementation would require changing an approved product decision.

## Final implementation report

Report:

1. repositories/branches/commits changed;
2. migrations added;
3. new canonical module/contracts;
4. authentication adapter behavior;
5. permission registry and scope/context enforcement;
6. Access UI/API integration status;
7. Workforce integration slice completed;
8. legacy bearer paths found and removed/remaining with reason;
9. tests/build results;
10. unresolved risks/blockers;
11. exact next step for independent GPT spec-vs-code-vs-test audit.
