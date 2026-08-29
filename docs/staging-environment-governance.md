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
