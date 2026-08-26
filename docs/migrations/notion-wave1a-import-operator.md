# Notion Wave 1A D1 import operator

This operator turns the Founder-reviewed canonical CSV bundle into one deterministic D1 SQL plan. It **does not execute D1**.

## Locked cutover contract

- source scope: `pino-crm-wave1a-2026-08-25`
- source checksum: `b697e3a603de03fcb6482d0ac9ab1105eab52bbbfaef48864612bee889e016bc`
- cutover local date: `2026-08-26`
- canonical rows: 118 Students, 92 Parents, 74 Parent phone identifiers, 117 Guardian relationships, 33 Subscriptions, 33 opening Service Unit movements
- opening Service Units: 395
- legacy mappings: 364
- catalog: exactly four canonical Paths seeded by migration 0040

The operator fails closed on source checksum drift, any blocker row, count drift, duplicate source keys, missing identity endpoints, Path drift, invalid cadence/start date, missing or non-positive opening movement, or opening-unit mismatch.

## Deterministic identity

Migration-created canonical IDs are deterministic UUIDv7 values derived from the locked source checksum, an entity namespace, and source key. The timestamp portion uses the cutover date. Re-running the planner on the same bundle produces the same IDs and SQL.

Subscription legacy identity uses `source_key`, not only the Notion page id. This is required for the Founder-reviewed Bảo Trân split, where one legacy Subscription row becomes two canonical Subscriptions.

## Subscription state order

Canonical D1 triggers require a new Subscription to begin as `DRAFT`. The generated plan therefore orders each Subscription as:

1. insert `DRAFT` Subscription;
2. insert one positive `PURCHASED` Service Unit movement containing the opening balance;
3. transition the Subscription to `ACTIVE`.

No historical `CONSUME` movements are reconstructed.

## Generate a plan

```sh
npm run ops:notion-wave1a:import-plan -- \
  --bundle-dir <reviewed-bundle-dir> \
  --output-dir <plan-output-dir>
```

Outputs:

- `import-plan.json` — immutable release facts, exact expected counts, bundle checksum, SQL plan checksum, and canonical Path targets.
- `wave1a-import.sql` — ordered SQL statements only. The file contains no `BEGIN TRANSACTION`; the release operator must execute the statements through one D1 transactional batch and verify the result.

## Required gates before production application-data write

1. exact planner commit is merged to `main` and CI is green;
2. regenerate plan from the locked reviewed bundle;
3. local D1 starts from migrations 0001–0040 and the plan applies cleanly;
4. local reconciliation matches all expected counts and 395 ledger units;
5. re-applying the same plan fails closed rather than duplicating data;
6. production SELECT-only preflight confirms migrations through 0040, the exact four Path IDs, and no conflicting Wave 1A mappings/application rows;
7. production gate records exact source checksum, bundle checksum, plan checksum, main SHA, expected post-import counts, and operator command;
8. production execution uses one transactional D1 batch;
9. SELECT-only post-import reconciliation proves identities, relationships, ACTIVE Subscriptions, one PURCHASED movement each, total balance 395, and exact legacy mappings.

No ad-hoc SQL import is permitted.
