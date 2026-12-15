# PAP-976 — Staging D1 0117–0139 catch-up admission (PIC takeover)

Status: **HOLD — PREPARED, NOT APPROVED, NOT APPLIED**

This is a staging-platform migration admission package, not PAP-879 BO UI source. It only concerns `pino-core-staging` D1 `a1eb92f1-66b8-4f03-a01b-73dfec1480f4`. The PIC D1 `e280232e-8690-426f-8bad-62178b441887` and all Production resources are out of scope.

## Pinned candidate and source

- Candidate ID: `pap976-staging-catchup-20261024`
- Core source SHA: `2b198feec6c4f8f962eb8ae911f6da3ebdf02a43` (Core #1829 merged; stage guard source only, **not yet serving staging**).
- SHA256 of **all tracked `migrations/` Git tree entries** in the canonical admission workflow format: `ae8866a92127743446892e5742d4b6ce2c5b9d23b5a85feed2febe77734683f6`.
- Exact pending count: **20**, from `0117` to `0139` (filename-number gaps intentionally preserved). List and exact names are in the adjacent candidate JSON.
- Initial ledger must be `0116_workforce_shift_leader.sql`; final ledger `0139_bo_shared_public_views.sql`.
- Required object checks: `bo_shared_public_views` and `bo_shared_public_view_audit`; preflight `PRAGMA foreign_key_check` empty before and after. Actual row counts/constraints need post-apply proof.

## Risk classification (not just BO)

- `0118`: **DROP TRIGGER** `workforce_teaching_timekeeping_requires_reconciled_sessions` changes Timekeeping admission behavior. Domain consent/checks required.
- `0119`: `ALTER TABLE subscriptions ADD COLUMN activation_requires_placement ... DEFAULT 0` and replace four subscription plan snapshot/contract triggers; adds deferred-activation guard. Domain consent/checks required.
- `0124` to `0133`: creates Payroll periods, adjustments, decisions and settlement tables/triggers; `0133` replaces `payroll_settlement_adjustment_snapshot_guard`. Finance owner consent and row/guard invariants required.
- `0135`–`0138`: TV configuration/replay/observations, Shop purchase/equip constraints; no payment, PLS write or sends as part of migration.
- `0139`: two shared BO Saved View tables + indexes, under `access_users` FK.

Static SQL audit of all 20 files found no top-level `INSERT`, `UPDATE`, `DELETE` or `DROP TABLE` statements; this **does not** prove semantic safety of trigger changes. Migration rehearsal on synthetic SQLite was previously reported; Codex scratch `/workspace/scratch/bo-audit/migration-admission/REVIEW.md` is **not** available from the connected i5 at takeover. Do not treat inaccessible notes as independent evidence.

## Admission contract — must satisfy before any shared D1 mutation

1. **Founder explicitly approves PAP-976 20-file exact package and acknowledges cross-domain changes**; Timekeeping, Subscription, Payroll owners have review receipts. Approval for BO UI is not approval for 0118/0119/Payroll changes. Switch candidate `authorized` to `true` only in its own reviewed PR after explicit approval.
2. Pin and review candidate manifest from `origin/main`; compute exact **manifest file SHA256** from the fetched bytes and set `STAGING_D1_APPROVED_MANIFEST_SHA256` to that value via an authorized narrow settings writer. The currently checked-in PAP-719 candidate is `authorized:false` and must not be reused/falsified. Manifest contains source SHA, full migration-set digest, fixed D1 target, approval issue and `productionMutation:false`.
3. Stage-wide **exclusive D1 writer lease**: check active deployments, migrations, CI runners, exact ledger, table/trigger expectations, `PRAGMA foreign_key_check`, and absence of concurrent writes. Abort on any drift. Do not overlap FC1 Staging Acceptance writer or a second PIC mutation.
4. Obtain a **fresh D1 Time Travel bookmark immediately before mutation**, store readback and rollback decision owner; demonstrate recoverability/runbook in a disposable D1. Time Travel restore on shared staging could roll back concurrent app writes; no blind restore.
5. Dispatch the **canonical** `.github/workflows/candidate-staging-migration-rehearsal.yml` with exact `candidate_id`, `manifest_hash`, `core_sha` and `migration_set_digest`, after the manifest has been merged/approved and the write token is explicitly scoped. **Its misleading name notwithstanding, this workflow calls `wrangler d1 migrations apply ... --remote` and mutates live staging. It is not a dry-run.**
6. Verify all 20 final ledger entries with no skips/duplicates; terminal `0139`, both Views tables and integrity/FK checks; check existing historical entity counts and representative Subscription/Timekeeping behavior with **read-only** proofs. Pin source SHA and safe staging Worker deployment separately; verify serving version and app actor scopes.
7. Actual staging Team `PINO_STAFF_PASSWORD_EMAIL` and Core SpeedSMS/Zalo bindings remain potentially live until the **deployed** email/OTP guards are proven on serving Workers. PR merge/CI is insufficient. Never send actual email/SMS/Zalo or run side-effect-capable integration writes while `HOLD_OUTBOUND`.

If a step fails: stop, preserve evidence, no automatic retry or force-migration and no fabricated migration ledger. Do not deploy Production, change shared DNS/Access or silently promote PAP-879/PAP-650/PAP-938/Staff. BO UI development/preview can continue independently.

## Takeover status

PIC may own this **admission package and preflight** independently; **shared staging D1 migration execution** requires the explicit founder approval, domain sign-offs and writer authorization above. Record receipts in PAP-976. Platform Core PR #1829 has already merged as a source guard, but must still be promoted to staging through the governed serving chain before treating it as runtime proof.

## Independent pinned-source SQLite rehearsal — PASS (PIC 2026-10-24)

Executed on i5 using a **clean isolated checkout** `D:\\pino-audit\\pap976\\source`, with `git rev-parse HEAD = 2b198feec6c4f8f962eb8ae911f6da3ebdf02a43`; command `node scripts/staging-migration-synthetic-rehearsal.mjs --root D:\\pino-audit\\pap976\\source` returned exit 0 and `PASS_DISPOSABLE_SQLITE_ONLY`. It applied **137/137** ordered SQL migrations on in-memory SQLite, inserted only predeclared synthetic cross-app fixtures after migration 0116, checked foreign keys after 0116/0119/0129/0136/0139 (each **0 violations**), and confirmed synthetic parent/student/guardian/ACTIVE subscription each survived with count 1. No DB/Worker Cloudflare call or live data access in rehearsal. **Limitations persist:** not Cloudflare D1, not representative real staging data, not tested live backup/restore, not evidence that the trigger semantics have business approval, and does not authorize remote migrations.
