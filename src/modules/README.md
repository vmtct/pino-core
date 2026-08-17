# Business modules

Business capabilities in `pino-core` live under this directory as modules inside the modular monolith.

Current modules include access policy, booking, catalog, content, delivery, identity, intake, media, membership, and shared module support. Each module owns its domain model, application use cases, repository contracts, and infrastructure adapters where applicable.

`content` owns the Piner learner/parent product-copy registry, draft/release lifecycle, and public published bundle. It owns presentation language only; it must not become an alternate source of access, membership, booking, progression, attendance, authentication, or capacity rules.

## Boundary rules

- A module must not import another module's persistence adapter.
- A module must not query another module's tables directly unless an accepted ADR explicitly defines that shared transactional boundary.
- Cross-module behavior should be expressed through application/domain contracts and composed at an orchestration boundary.
- Canonical IDs come from Core; external vendor IDs and semantic content keys remain references, not domain identity.
- New domain ownership or a material boundary change requires architecture documentation and, when it changes an accepted decision, a new ADR that supersedes the old one.

See `../../AGENTS.md`, `../../docs/principles.md`, `../../docs/system-context.md`, and `../../docs/adr/` before changing module boundaries.
