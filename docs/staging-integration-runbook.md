# Staging integration runbook

Status: canonical remote staging is materialized and operational.

`pino-core-staging` is the only long-lived staging Worker and `pino-core-staging` is its canonical D1. This runbook defines how staging is maintained and used; it does not authorize production mutation.

## Canonical contract

`wrangler.jsonc` is the source contract for staging bindings. It contains the staging `DB`, `MEDIA`, `STAFF_DOCUMENTS`, `MEMBER_MEDIA`, non-secret environment vars and the declared required secret names. `npm run verify:runtime-config` validates this shape. `npm run deploy:staging` refuses an unmaterialized staging D1 or Zalo App ID.

The canonical staging bindings are:

- `DB`: `pino-core-staging`.
- `MEDIA`: `pino-media-staging`.
- `STAFF_DOCUMENTS`: `pino-staff-documents-staging`.
- `MEMBER_MEDIA`: `pino-member-media-staging`.

`MEMBER_MEDIA_BUCKET_IDENTITY` must equal the exact `MEMBER_MEDIA` bucket name. Protected-member delivery never falls back to general media or production storage.

## Normal execution order

1. Resolve the exact reviewed Core SHA and confirm main CI is green.
2. Run `npm run verify` locally or through the governed staging workflow.
3. Apply all pending migrations to `pino-core-staging` before deploying a Worker that needs them.
4. Verify the migration ledger and database integrity.
5. Deploy the exact reviewed Worker SHA to `pino-core-staging`.
6. Keep staging behind its private/non-production perimeter; application authorization still applies.
7. Seed only controlled synthetic or explicitly approved sanitized fixtures.
8. Run the relevant Parent, TOS, BO, Open Studio, Pinoria or protected-media probes.
9. Remove disposable fixtures when the test contract requires cleanup and preserve only review evidence.

## Feature isolation

Prefer local fixtures first and canonical staging second. A feature-specific remote Worker or D1 is allowed only when the test is destructive or strongly isolated. Such a resource is temporary, must be listed in `ops/staging-resource-registry.json`, and must include an owner plus retirement condition.

Historical review documents may retain the names of retired feature staging resources. Runtime/deployment configuration must not depend on them after retirement.

## Safety

- Never point staging at production D1 or R2 resources.
- Never use production Parent credentials or production application data as fixtures.
- Never expose private control planes through a public route for convenience.
- Never treat a successful staging deploy as production authorization.
- If schema, binding, secret or identity checks fail, stop before fixture mutation or dependent-surface verification.

Production release remains a separately governed exact-SHA operation.
