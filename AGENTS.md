# PINO Core — AI Working Contract

This file is the entry point for coding agents and architecture-aware automation.

## Read order

Before changing architecture or business behavior, read:

1. `docs/system-context.md`
2. `docs/principles.md`
3. `docs/architecture.md`
4. `docs/platform-foundations.md`
5. the relevant feature spec in `docs/features/`, when one exists
6. relevant accepted ADRs in `docs/adr/`
7. relevant module source, migrations, and tests

Before changing local development tooling, application launch behavior, ports, worktree conventions, or cross-repository local setup, also read `docs/local-development.md`.

Before changing TOS authorization, authentication-to-user access, roles, permissions, scopes, protected internal actions, or legacy staff-auth migration, also read `docs/access-control-doctrine.md` and `docs/features/approved/tos-access-control.md`.

Before introducing or changing Founder-configurable business policy, policy effective dates/versioning, policy resolution/composition, policy-management UI, or configuration that might be mistaken for policy, also read `docs/features/approved/policy-center.md` and ADR 0016.

## Feature-spec authority

Feature specs separate product intent from implementation state.

- `APPROVED` — founder-approved behavior and direct implementation authority unless superseded.
- `RECONSTRUCTED` — current-state documentation derived from code/ADRs; useful for understanding reality, but not automatic authority for future changes.
- `PROPOSED` — future proposal only; do not implement it merely because it exists in Git.
- `SUPERSEDED` — historical only.

Implementation state (`IMPLEMENTED`, `PARTIAL`, `NOT_STARTED`) is separate from spec authority. Never interpret `IMPLEMENTED` as proof that every reconstructed behavior has founder approval for future evolution.

## Non-negotiable invariants

- `pino-core` owns canonical domain identity and rules for capabilities implemented in Core.
- External IDs are mappings; they must not become canonical IDs.
- Keep the modular monolith. Do not introduce a microservice or domain-specific database without an accepted ADR.
- Do not couple domain/application code directly to vendor APIs or Cloudflare-specific adapters.
- Do not bypass module boundaries by importing another module's persistence adapter or querying its tables for convenience.
- Use the established transactional model for state + audit correctness; do not replace protected D1 invariants with read/check/write logic in JavaScript.
- Public, founder, member, and internal contracts are separate security/trust boundaries. Do not expose private Founder control-plane capabilities through the public fetch surface.
- `pino-web` and `pino-team-os` are application surfaces, not alternate owners of Core domain rules.
- Notion remains valid only for explicitly unmigrated operational/CMS domains. Never assume that “Notion” or “D1” is globally authoritative without checking domain ownership.
- A material architecture change requires documentation. If it changes an accepted decision, add a new ADR that supersedes the prior record rather than editing history silently.
- Local development tooling must not silently reset, stash, force-checkout, merge, delete repositories, or deploy production state.

## Platform-foundation discipline

Every new or materially changed feature must complete the `Platform Foundations Review` in `docs/features/TEMPLATE.md` before implementation authority is granted.

Read `docs/platform-foundations.md` and explicitly address:

1. Domain Authority and Canonical Identity
2. Access Control, Actor Context, and Trust Zone
3. Lifecycle and Time
4. Mutation Safety, Idempotency, and Concurrency
5. Audit and Change Provenance
6. Policy, Configuration, and Decision Ownership
7. Errors, Observability, and Operational Failure

A foundation may be `NOT_APPLICABLE`, but the feature spec must explain why. Do not silently skip a foundation because the happy-path UX does not expose it.

Do not create a generic platform service merely because a foundation question exists. Reuse existing platform support where present and introduce shared runtime only when concrete cross-domain need justifies it.

## Policy-center discipline

For F6, classify materially relevant choices as:

- `INVARIANT`
- `POLICY`
- `OPERATIONAL_DECISION`
- `DEPLOYMENT_CONFIG`

Only `POLICY` is a candidate for the Founder Policy Center.

- Do not convert a domain invariant into editable policy merely to make the system flexible.
- Do not store changing business policy in route constants, UI constants, environment variables, or application-local settings when canonical historical policy is required.
- Do not move Manager assignments, publishes, exception resolution, or other dated operational decisions into Policy Center.
- Do not move D1 bindings, secrets, service endpoints, environment names, or other deployment configuration into Policy Center.
- Policy Center is a unified Founder governance surface, not a generic rules engine.
- Domain modules own policy payload meaning, validation, resolution, composition, and runtime effects.
- Do not invent a universal GLOBAL/CENTER/PATH/RUNNING_CLASS override hierarchy for policy targets.
- Active/effective historical policy must not be rewritten in place when versioned history is required; create a new version with effective-time semantics.
- Protected policy operations must use canonical Access Control and required audit events.
- Impact Preview, if implemented, must be supplied by the owning domain and clearly remain advisory until activation/commit.
- Workforce is the first intended Policy Center integration, but do not require unrelated domains to adopt policy runtime merely to implement Workforce.

## Access-control discipline

When work touches a protected TOS capability, read `docs/access-control-doctrine.md` and `docs/features/approved/tos-access-control.md` before implementation.

- Deny by default when no explicit permission grants access.
- Authorize by stable permission contract, scope, and contextual policy; never by job title, UI route, client-side state, Access group, email allowlist, or hard-coded role name.
- Treat roles as configurable permission bundles rather than application behavior switches.
- Client-side visibility is not authorization. Every privileged server action requires server-side authorization.
- Cloudflare Access is the approved TOS authentication boundary for integrated v1; pino-core remains authorization authority.
- Authentication resolves an external identity to a canonical User. Do not treat long-lived client/session permission claims as canonical effective access.
- User and StaffMember are distinct concepts even when linked.
- Protect the built-in Founder role and the last active Founder recovery path.
- `access.user.manage` and `workforce.policy.manage` are GLOBAL-only in v1.
- All four v1 scopes (`GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS`) are implemented as single-scope RoleAssignments; do not invent role/scope inheritance or compound scope expressions.
- Workforce is the first end-to-end integration slice; self-service permissions require their approved target-self contextual policy.
- Access-management mutations and privileged domain mutations must emit the required audit events.
- Do not introduce ad-hoc permission strings in route code; register permissions through the canonical permission contract/spec.
- Legacy username bearer links are not an approved privileged TOS auth path and must be removed after the replacement Access + canonical User path is verified. Do not preserve a hidden bypass.
- Any new TOS feature that reads non-public data or performs privileged actions must complete the access/trust portion of the canonical foundation review before implementation authority is granted.

## Change discipline

For architecture-affecting or business-behavior work:

1. identify the owning module/domain;
2. identify the relevant feature spec and its authority status;
3. complete or verify the Platform Foundations Review;
4. classify F6 decisions and read Policy Center authority when business policy is involved;
5. identify the current ADR/invariant;
6. implement only approved behavior (or explicit current founder instruction);
7. update tests and migrations as required;
8. update feature/architecture docs in the same change when system behavior changes;
9. record a new ADR when decision rationale changes.

If documentation and executable behavior disagree materially, report the drift and investigate before broad refactoring.
