# Business modules

Business capabilities in `pino-core` live under this directory as modules inside the modular monolith.

Current modules include access control, center, media, operating cycle, policy center, and workforce. Prototype learner, guardian, intake, catalog, delivery, membership, access-policy, and booking modules were retired by greenfield rebase Slice A0; their replacements begin in A1 and are intentionally absent here.

## Boundary rules

- A module must not import another module's persistence adapter.
- A module must not query another module's tables directly unless an accepted ADR explicitly defines that shared transactional boundary.
- Cross-module behavior should be expressed through application/domain contracts and composed at an orchestration boundary.
- Canonical IDs come from Core; external vendor IDs remain mappings, not domain identity.
- New domain ownership or a material boundary change requires architecture documentation and, when it changes an accepted decision, a new ADR that supersedes the old one.

See `../../AGENTS.md`, `../../docs/principles.md`, `../../docs/system-context.md`, and `../../docs/adr/` before changing module boundaries.
