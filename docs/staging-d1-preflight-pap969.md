# PAP-969 — Staging D1 migration preflight (read-only)

PIC workstream: PAP-639, independent of FC1 PAP-879 BO UI. This document and script DO NOT authorize live migration/deploy or production mutations. PAP-722 owns migration repair, PAP-719 staging catch-up, PAP-512 product stage order.

## Live snapshot (2026-10-24 +07)

Staging D1 pino-core-staging: 117 ledger entries, through 0116, 2 student profiles, 1 subscription, 0 running classes.
Production D1 pino-core-prod: 134 ledger entries, through 0136, 123 student profiles, 21 subscriptions, 23 running classes.
17 production-only migration names are absent from staging (0117–0129, 0132–0133, 0135–0136). Source additionally contains 0137 Pinoria TV runtime observations, 0138 Pinoria Quick Choice Shop, 0139 BO public views. At this source snapshot 20 migration files are missing from staging. Compare actual filenames and pinned source SHA; numeric gaps are intentional. Never blindly apply all source migrations.

Cloudflare staging read-only query SELECT * FROM pragma_foreign_key_check LIMIT 5 returned zero rows; does not establish full integrity or migration safety. Cloudflare rejected integrity_check as SQLITE_AUTH. The staging ledger has 0101_pinoria_starter_onboarding.sql applied 2026-10-17 15:12:18 UTC, despite historical PAP-722 failure; reconcile that issue against readback rather than assume it is currently pending.

Some pending migration SQL includes ALTER TABLE, data UPDATEs, PRAGMA foreign_keys, trigger replacements, indexes and new business tables. Review dependencies, pin the exact manifest for the authorized staging phase and dry-run on isolated disposable D1 with synthetic data before touching shared staging.

## Offline audit contract

The companion script scripts/staging-d1-migration-preflight.mjs is pure read-only: it never connects to Cloudflare. Its inputs are a pinned source migrations directory plus two locally-exported structural JSON snapshots. Snapshot structure:

    {
      "database": "distinct-d1-identity",
      "observedAt": "2026-10-24T05:00:00Z",
      "applied": [{"name": "0116_workforce_shift_leader.sql"}],
      "schemaObjects": [{"type": "table", "name": "example", "sql": "CREATE TABLE example (id TEXT)"}],
      "foreignKeyViolationCount": 0
    }

This is only an example, not a complete ledger. Export all applied migration names via SELECT name,applied_at FROM d1_migrations ORDER BY id. Optional schema objects via SELECT type,name,sql FROM sqlite_master WHERE type IN ('table','index','trigger','view') AND name NOT LIKE 'sqlite_%' ORDER BY type,name. Check FKs via SELECT * FROM pragma_foreign_key_check LIMIT 1. Set violation count to zero only when no rows returned; omit when not checked. No business data rows or PII in snapshots.

From a clean pinned checkout, run:

    node --test scripts/staging-d1-migration-preflight.node-test.mjs
    node scripts/staging-d1-migration-preflight.mjs --migrations migrations --staging /secure/stage.json --production /secure/prod.json --output /secure/d1-parity.json

Output explicitly reports production-ahead/staging-ahead/source-only/unknown and optional schema object diffs. DRIFT or missing FK check exits 2, invalid inputs exit 1. Any parity result is advisory: migrationAuthorized is always false.

## Execution fence

1. Read back immutable source SHA, current Core/Team/Web service bindings, real staging D1 and role-protected ingress, D1 writer lock, and exact migration ledger.
2. Inspect candidate SQL one by one for data rewrites, FK/trigger changes, and future BO/TV domain dependency; do not auto-upgrade to latest migration just to match a number.
3. Prove a supported Cloudflare D1 backup/bookmark and restoration procedure (time travel or export as available), capturing a safe recovery handle before live changes.
4. Dry-run on an isolated disposable database with deterministic synthetic fixtures, verify FK and contract/API tests, no pre-production E2E.
5. Only a separate Jira-authorized resource-locked mutation may update shared staging D1. Never touch production. Verify postmigration ledger/schema/FKs and deployed serving SHA/version and capture productionMutation=false.
6. Keep FC1 BO UI Preview and Founder acceptance datasets unchanged; no global staging reset, outbound email/SMS/Zalo/payment effects, or public access bypass. Record results to PAP-969 and reconcile PAP-722/PAP-719.
