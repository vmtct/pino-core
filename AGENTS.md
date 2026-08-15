# PINO Core — AI Working Contract

This file is the entry point for coding agents and architecture-aware automation.

## Read order

Before changing architecture or business behavior, read:

1. `docs/system-context.md`
2. `docs/principles.md`
3. `docs/architecture.md`
4. relevant accepted ADRs in `docs/adr/`
5. relevant module source, migrations, and tests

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

## Change discipline

For architecture-affecting work:

1. identify the owning module/domain;
2. identify the current ADR/invariant;
3. implement the smallest coherent change;
4. update tests and migrations as required;
5. update architecture docs in the same change when the system model changes;
6. record a new ADR when decision rationale changes.

If documentation and executable behavior disagree materially, report the drift and investigate before broad refactoring.
