# PAP-972 — Staging read-only nightly observer

Owner: PIC PAP-639. Independently maintained from FC1/PAP-879 BO UI and PAP-719 staging deployment. This workflow is NON-GATING observation only, not a release controller, E2E runner, Jira status authority, or permission to write staging data.

## Workflow contract

GitHub Actions workflow .github/workflows/staging-platform-readonly-observe.yml runs on manual dispatch or each night at 21:19 UTC / 04:19 Asia/Ho_Chi_Minh. It runs only on main with contents:read GitHub permissions. It tests the read-only tool, then observes Core, Team OS and Web staging Workers and staging D1. It publishes a seven-day JSON receipt artifact named pap972-staging-readonly-receipt-{run-id}. Failed checks mark the observational GitHub run red but do not block PR merges, deployments or releases.

Exactly eight network operations are allowed: GET settings for each of three known staging Workers, GET deployments for the same three Workers, and two fixed D1 SELECT queries using the Cloudflare D1 query API. The two SQL strings are SELECT name FROM d1_migrations ORDER BY id, and SELECT * FROM pragma_foreign_key_check LIMIT 1. The D1 REST API uses HTTP POST even for a SELECT. No parameter permits arbitrary SQL, production Worker, production D1 or mutation endpoint. Uses existing CLOUDFLARE_API_TOKEN for Worker metadata GETs and dedicated CLOUDFLARE_D1_STAGING_READ_TOKEN for the two D1 SELECTs (as used by existing notion-wave1a-staging-readonly workflows). Both credentials are required and never printed. The D1 read credential cannot be silently substituted with a generic Worker token.

## Status contract

HOLD: production binding detected, missing staging D1, missing Worker, invalid active version, unknown migration, FK violation or missing/unauthorized Cloudflare API response.

OBSERVED_WITHOUT_RUNTIME_ACCEPTANCE: staging bindings and active Worker versions observed; staging D1 ledger readable and FK check returns zero rows. Expected warnings include STAGING_SCHEMA_PENDING and OUTBOUND_CAPABILITY_PRESENT. Warning-free observations remain metadata only.

Do NOT interpret either status as API functionality, login/ACL acceptance, outbound runtime suppression, source SHA provenance, or visual parity. Every report has writeTestAuthorized=false, runtimeAclTested=false and productionMutation=false. Worker serving SHA is UNVERIFIED because Workers deployment/version metadata cannot alone prove repo source SHA. PAP-512/PAP-719 separately own exact serving SHA and authenticated runtime acceptance.

Baseline 2026-10-24: stage 117 migrations, production 134, Core source 137. Source-to-staging gap is 20 migrations; pending migrations in read-only receipts are intentionally warning-level until a separately admitted safe stage migration. No bulk auto-migrate.

## Next capability boundary

PAP-969 must resolve ordered schema admission with a verified backup/isolated dry-run; PAP-971 must prove no real outbound email/SMS/Zalo/payments, plus authenticated negative ACL behavior; PAP-970 must seed synthetic test records on disposable staging DB with idempotent cleanup using the canonical Core domain semantics. Only then add bounded API/ACL/integration tests reusing PAP-206 harness. No browser E2E before Production ship under PAP-512.

Until merged, the new nightly schedule is not active (GitHub scheduled workflows run from default branch only). Once approved and merged, an operator may run a manual dispatch to verify live observational permissions. This PR neither deploys Workers nor mutates any D1/R2/production resource.
