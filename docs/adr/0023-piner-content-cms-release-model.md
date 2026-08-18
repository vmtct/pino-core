# ADR 0023: Piner Content CMS uses Core/D1 semantic registry with immutable releases

## Status

Accepted

Date: 2026-08-18

## Context

Pre-Governance Piner work established a useful product direction for configurable learner/Parent-facing copy: semantic keys, Founder draft editing in TOS, coherent publish, rollback, and a public Piner read bundle. That work was implemented on a legacy branch before current Feature Governance, Access Control, and Policy doctrine existed.

The legacy branch also used an ADR number that now collides with canonical ADR 0016, introduced a migration/runtime that has never been reconciled from current main, and authorized Founder writes through a configured email allowlist. Current platform doctrine requires canonical TOS User/Permission/Scope authorization and separates editable presentation content from business Policy.

Governance reconciliation under issue #12 has now re-approved the product/architecture direction without importing the legacy runtime as authority.

## Decision

1. `pino-core` owns canonical Piner product-copy registry, drafts, versions, releases, rollback semantics, audit, and runtime read contract.
2. Cloudflare D1 is the canonical persistence target for this feature.
3. `pino-team-os` is the Founder editing/control surface only; it is not canonical content ownership.
4. Piner consumes a read-only Core content bundle and does not query D1 directly.
5. Content is addressed by stable semantic product-meaning keys, not component/prototype/DOM identifiers.
6. Every registered key has a source-controlled fallback value.
7. Founder Draft is private working state and is never returned by the runtime/public read contract.
8. Publish creates one coherent immutable release for a product/locale snapshot. Runtime must not observe a partially published set of per-key updates.
9. Rollback never rewrites history. It creates a new later release reproducing a selected historical snapshot.
10. `vi-VN` is the initial locale; registry/release/read contracts remain locale-aware.
11. Templates may use only registered named placeholders. They cannot execute arbitrary code or business logic.
12. Piner copy is presentation content, not generic business Policy. It cannot control Membership, access, Booking, Registration, capacity, Journey, Practice entitlement, Attendance, authentication, pricing, or feature flags.
13. Founder mutations use canonical TOS authorization with these GLOBAL-only permissions:
   - `content.piner.view`
   - `content.piner.edit`
   - `content.piner.publish`
   - `content.piner.rollback`
14. Email allowlists, Cloudflare Access groups, UI visibility, role names, and client claims are not Piner Content authorization.
15. The legacy `0008_piner_content_registry.sql` and legacy runtime are evidence only. A fresh current-main technical handoff must authorize any new migration/implementation.

## Rationale

Semantic keys decouple product language from UI component structure. Source fallbacks keep the application complete before the first release and provide a bounded degraded path. Draft/publish separation lets Founder iterate without leaking half-finished language. Snapshot releases make publication atomic and rollback explainable.

Keeping content in Core prevents TOS and Piner from forking truth, while keeping this capability outside Policy Center avoids treating editable copy as if it were a business-operating rule.

GLOBAL-only authorization matches the current product model: Piner copy is one global product/locale registry. Center/Path-specific copy can be introduced later only through a new explicit scoping decision.

## Consequences

Positive:

- one canonical Piner copy source for TOS and Piner;
- safe draft workflow;
- coherent releases and monotonic rollback history;
- no Founder email bypass;
- business rules cannot be silently changed through copy;
- future locales can reuse semantic key meaning.

Trade-offs:

- production implementation must be redesigned from current main rather than cherry-picking the existing branch;
- release snapshots require deliberate persistence/query design under D1/Worker limits;
- semantic keys become compatibility contracts and need controlled retirement;
- placeholder validation requires a registry/schema rather than arbitrary strings.

## Invariants

- draft is not published;
- runtime never exposes drafts;
- publish is coherent for the whole release snapshot;
- historical releases are immutable;
- rollback creates a new release;
- source fallback exists for every registered key;
- semantic keys do not depend on prototype/component structure;
- content never authorizes or computes business behavior;
- privileged Founder writes are authorized server-side through canonical TOS Access Control;
- legacy migration/runtime is not executable authority.

## Migration / rollout

A future `READY_FOR_CODEX` handoff must define:

- fresh current-main D1 schema/migration;
- source-registry synchronization and key-retirement behavior;
- draft revision/concurrency strategy;
- release snapshot/rollback transaction semantics;
- placeholder validation;
- cache/ETag/release-read contract;
- TOS command APIs and authorization/audit integration;
- runtime typed copy helper and fallback behavior;
- tests proving no draft leakage, coherent publish, immutable history, rollback-as-new-release, and deny-by-default Founder writes.

Do not run or cherry-pick the legacy migration merely because its numeric slot is available.

## Supersedes / superseded by

This is the canonical current-main governance decision for Piner Content CMS. The pre-Governance branch-local `0016-piner-content-core-d1` decision is retained only as historical evidence and is not a canonical ADR because its number collides with canonical ADR 0016.

## Related

- `../features/approved/piner-content-cms.md`
- `../features/approved/tos-access-control.md`
- `0016-policy-center-domain-owned-policy-governance.md`
- `../features/intakes/piner-cluster-issue-12-2026-08-18.md`
