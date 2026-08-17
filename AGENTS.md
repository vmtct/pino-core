# PINO Core — AI Working Contract

This file is the entry point for coding agents and architecture-aware automation.

## Read order

Before changing architecture or business behavior, read:

1. `docs/system-context.md`
2. `docs/principles.md`
3. `docs/architecture.md`
4. the relevant feature spec in `docs/features/`, when one exists
5. relevant accepted ADRs in `docs/adr/`
6. relevant module source, migrations, and tests

Before changing local development tooling, application launch behavior, ports, worktree conventions, or cross-repository local setup, also read `docs/local-development.md`.

Before changing TOS authorization, identity-to-user access, roles, permissions, scopes, or protected internal actions, also read `docs/access-control-doctrine.md` and `docs/features/proposals/tos-access-control.md` or their approved/superseding successors.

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
- Public, founder, and internal contracts are separate security boundaries. Do not expose private Founder control-plane capabilities through the public fetch surface.
- `pino-web` and `pino-team-os` are application surfaces, not alternate owners of Core domain rules.
- Notion remains valid only for explicitly unmigrated operational/CMS domains. Never assume that “Notion” or “D1” is globally authoritative without checking domain ownership.
- A material architecture change requires documentation. If it changes an accepted decision, add a new ADR that supersedes the prior record rather than editing history silently.
- Local development tooling must not silently reset, stash, force-checkout, merge, delete repositories, or deploy production state.

## Access-control discipline

When work touches a protected TOS capability, read `docs/access-control-doctrine.md` and `docs/features/proposals/tos-access-control.md` or their approved/superseding successors before implementation.

- Deny by default when no explicit permission grants access.
- Authorize by stable permission contract, scope, and contextual policy; never by job title, UI route, client-side state, or hard-coded role name.
- Treat roles as configurable permission bundles rather than application behavior switches.
- Client-side visibility is not authorization. Every privileged server action requires server-side authorization.
- Authentication only resolves the Principal/User. Do not treat long-lived client/session permission claims as canonical effective access.
- User and StaffMember are distinct concepts even when linked.
- Access-management mutations and privileged domain mutations must emit the required audit events.
- Do not introduce ad-hoc permission strings in route code; register permissions through the canonical permission contract/spec.
- Any new TOS feature that reads non-public data or performs privileged actions must complete the `Access Control` section in the canonical feature spec before implementation authority is granted.

## Change discipline

For architecture-affecting or business-behavior work:

1. identify the owning module/domain;
2. identify the relevant feature spec and its authority status;
3. identify the current ADR/invariant;
4. implement only approved behavior (or explicit current founder instruction);
5. update tests and migrations as required;
6. update feature/architecture docs in the same change when system behavior changes;
7. record a new ADR when decision rationale changes.

If documentation and executable behavior disagree materially, report the drift and investigate before broad refactoring.
