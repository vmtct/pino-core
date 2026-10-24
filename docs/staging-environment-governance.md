# Staging environment governance

`pino-core-staging` is the single canonical long-lived staging runtime for `pino-core`.
Its canonical D1 is also `pino-core-staging`.

Feature-specific staging Workers or D1 databases are temporary test infrastructure, not new product environments. They may exist only when isolation is required for destructive fixtures, schema experiments, or a bounded E2E proof that cannot safely share canonical staging.

## Rules

- Long-lived staging Worker: `pino-core-staging` only.
- Long-lived staging D1: `pino-core-staging` only.
- Feature staging must never be referenced by production configuration or become a source of truth.
- New feature staging requires an owner, creation date, explicit retirement condition, and synthetic/sanitized data only.
- Prefer local D1 for deterministic tests and canonical staging for integrated non-destructive tests.
- Use an ephemeral remote D1 only when remote isolation is materially required.
- Delete feature Worker/D1 resources after their evidence is captured and the owning stream no longer depends on them.
- Historical review documents may preserve retired environment names as evidence.
- Production remains separately gated; staging authorization never implies production authorization.

## Canonical synthetic fixtures

Long-lived integrated staging may keep small deterministic synthetic fixtures when multiple surfaces depend on the same identifiers. The current TOPPI fixture uses Center `00000000-0000-7000-8000-000000000001` and synthetic operator `toppi-staging-operator` / `toppi.staging@pino.invalid`, scoped to that Center with only `team.bo.access`, `toppi.enrollment.view`, and `toppi.enrollment.manage`.

These identifiers are staging-only, contain no production identity or learner data, and must never be promoted into production configuration.
## Current registry

The machine-readable registry is `ops/staging-resource-registry.json`. It records canonical resources plus temporary or retired feature resources so parallel agents do not recreate permanent staging silos.

## Test routing

Use this priority order:

1. local Worker + local D1 fixtures;
2. canonical `pino-core-staging` for cross-surface integrated tests;
3. temporary feature Worker/D1 only for destructive or strongly isolated remote E2E.

A temporary environment must not be reused as a second permanent staging lane. Once the test need ends, retain the review evidence and retire the runtime resources.

## SOP: two-lane staging admission (PAP-512 Founder directive, 2026-10-24)

Choose the lane per deployed slice, not per epic. This policy changes staging sequencing only; production release governance is unchanged.

### Lane A — UI Preview Staging (early, no D1 migration)

**Purpose:** Founder approval of BO/TOS/TV UI layout, navigation, responsive behavior, visible role restrictions and prototype parity before backend/schema completion.

- Deploy an isolated, access-protected preview Worker at an immutable source SHA. Use *existing* non-production Core staging bindings only when compatible, otherwise clearly labelled synthetic fixtures and no real writes. Do not add production bindings or expose an admin bypass.
- Admission: authorized Jira owner/scope; reviewed source + required exact-head green CI/build/security; staging environment identity and Worker-binding readback; protected Founder access; previous Worker version and rollback target.
- Forbidden: D1 migrations, remote schema mutation, production data, unbounded side effects, real email/SMS/payment sends, and claiming functional acceptance from fixtures.
- Evidence: accessible protected URL, actual serving SHA/version, screenshot/interaction parity matrix, explicit fixture-vs-live label, defects and Founder APPROVED/CHANGES_REQUIRED. A CI build or PR merge alone is NOT a staging deployment.
- If authentication or safe fixture isolation cannot be proven, HOLD. A UI-preview approval does not certify Core read/write, ACL persistence or production readiness.

### Lane B — Functional Staging (real non-production data path)

**Purpose:** Verify authorized actor sign-in, domain ACL, Core read/write/readback, migration-sensitive contracts and persistence.

- Reuse canonical staging D1/R2, not Production, and pin source/serving SHA. Inspect migration ledger and FK before mutations.
- **Only when schema truly requires it**, perform approved staging migration admission with tracked manifest/digest, shared D1 writer lock, recoverable Time Travel point, rollback owner and ledger/FK readback. Do not gate Lane A on this migration.
- Verify Manager/Staff entitlement and privacy, bounded real staging writes and readback, rollback version, and complete functional evidence. No fabricated PASS from fixtures.
- Founder functional checkpoint is distinct from preview checkpoint. Neither implies a Production release.

### Decision / handoff

1. Does the slice require a new D1 schema for the specific acceptance being requested? **No:** ship Lane A first. **Yes:** either split out an independent Lane A UI-preview slice or wait for Lane B admission; never fake functional truth.
2. A Lane A pass can coexist with Lane B HOLD; record both separately under one Jira scope/parent.
3. For PAP-512 preserve strict epic sequence (BO -> Pinoria TV -> TOS -> Staff) for functional Founder checkpoints. A UI preview does not silently advance a functional checkpoint or unblock the next epic unless the Founder explicitly changes sequencing.
4. Each checkpoint records Jira owner, lane, scope, pinned Git/serving SHA, protected URL, staging Worker/bindings, fixture-vs-real truth, role and visual evidence, rollback target, blocker and Founder decision.
