# PAP-970 — Synthetic fixture contract (planning-only)

PIC workstream PAP-639. Reuses the existing PAP-206 execution harness and the existing ops/fixtures cross-app staging fixture; does not introduce another E2E runner, Core domain repository, or authorization mechanism.

Use ops/fixtures/staging-fixture-manifest.mjs to create a deterministic run-namespaced **plan** for future staging fixture adapters. The plan maps case identities for students, parent, subscription lifecycle, class/diary, staff roles, payroll and Pinoria TV. It generates deterministic UUIDv7-shaped IDs, an example.invalid fake email, and named test scenarios. It does **not** output SQL, contact phone numbers, E2E scripts, or side-effecting operations.

Example request (as an external JSON file, not committed):
    {
      "runId": "staging-platform-20261024",
      "environment": "staging",
      "targetKind": "disposable-d1",
      "sourceSha": "0ae3714005ff2a6db1511437c99b1dfe11e053f0",
      "owner": "PAP-970"
    }

Use:
    node --test ops/fixtures/staging-fixture-manifest.node-test.mjs
    node ops/fixtures/staging-fixture-manifest.mjs --input /secure/fixture-request.json

Key boundaries:
- Only plans for disposable isolated staging D1 are accepted. Shared staging and production targets fail closed.
- Run IDs must be unique, stable and DNS-safe; all fixture identities are deterministic within a run and differ across runs. No real learner/staff identities, phone numbers or other production PII.
- The generated scenario expectations are intent placeholders, **not verified API outcomes**; all actual business mutations require canonical Core domain API adapters, schema-compatible migrations, ACL, and readback.
- Never call ops/staging-cross-app-fixtures.mjs --apply on shared staging from this plan. The historical cross-app fixture uses fixed IDs and has no PAP-970 run namespace/cleanup; inspect and adapt it before controlled integration tests.
- No test run may send email/SMS/Zalo/payment. PAP-971 outbound HOLD must be resolved first; no global staging database reset.
- Cleanup must be through owned compensating domain commands or disposable D1 destruction, not raw DELETE on immutable business ledgers.
- Keep persistent Founder-acceptance fixtures separate from ephemeral test data. A run plan alone never grants mutation authority.
- No browser E2E before Production ship as required by current PAP-512.

Next child work: adapter contract to seed through canonical domain APIs **only after** PAP-969 schema compatibility, PAP-971 outbound isolation, per-resource staging writer lock, and Founder-safe execution admission are proven. This source addition is strictly read-only/planning-only.
