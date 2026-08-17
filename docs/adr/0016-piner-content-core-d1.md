# ADR 0016 — Piner product copy is Core-owned D1 content

- Status: ACCEPTED
- Date: 2026-08-17

## Context

Piner Member Space now has a stable learner/parent-facing vocabulary and a nearly frozen UI reference. Keeping product copy distributed across React components, prototype post-processing, or a separate vendor CMS would make terminology drift likely and would force a second migration during production reconstruction.

The Founder needs one control plane in `pino-team-os` to edit, preview, publish, and roll back Piner copy without changing source code. Runtime Piner must consume only a published, coherent release so a vocabulary migration cannot appear partially applied.

Existing architecture allows CMS/configuration to remain outside Core until intentionally migrated. This ADR intentionally migrates the Piner product-copy domain only; it does not migrate every PINO CMS domain.

## Decision

1. `pino-core` owns the canonical Piner product-copy registry in D1.
2. Copy is addressed by stable semantic keys such as `piner.explore.premium.locked_badge`; component names and prototype version names are not content identity.
3. Canonical UUIDv7 IDs remain the entity identity for registry entries/releases. Semantic keys are stable application references.
4. Piner copy uses draft + immutable published-release semantics. Publishing creates one coherent release snapshot across all registered keys.
5. `pino-team-os` Founder is the private control plane for editing drafts, publishing releases, and rolling back by creating a new release from an older snapshot.
6. Runtime Piner reads the public read-only Core contract `GET /v1/piner/content`. It never reads D1 directly and never uses the Founder control-plane contract.
7. Source code retains a safe fallback value for every registered key. Before the first release, and during local/degraded operation, Core can return those seeded fallback values.
8. CMS copy never owns access, booking, membership, progression, or other business rules. Domain state such as `TRIAL_PREMIUM` / `EXPIRED_PREMIUM` may remain internal while CMS controls only their learner/parent presentation.
9. Other CMS/configuration domains may remain Notion-backed until they are intentionally migrated through their own authority change.

## Consequences

- Vocabulary changes such as `Trial` → `Trải nghiệm` can be published atomically.
- Piner production reconstruction can consume content from day one instead of hardcoding and migrating later.
- Founder edits are auditable and release history is durable.
- A content release is presentation state, not a domain-policy release.
- The prototype may continue to use source fallbacks until its runtime is wired to the Core content read contract; production Piner must use the contract with fallbacks.

## Supersession

This ADR narrows prior general statements that CMS may remain outside Core: **Piner learner/parent product copy is now intentionally migrated to Core/D1.** It does not supersede the allowance for other unmigrated CMS domains.
