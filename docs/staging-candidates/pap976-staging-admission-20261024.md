# PAP-976 — Independent staging D1 migration admission

Prepared 2026-10-24 (+07). Status: HOLD_EXECUTION, NOT FOUNDER-APPROVED. PIC took over the platform blocker from Codex. No BO UI files or Worker/app code are changed by this PR.

## Immutable candidate
- Manifest: docs/staging-candidates/pap976-staging-0117-0139-20261024.json
- Source SHA: 2b198feec6c4f8f962eb8ae911f6da3ebdf02a43 (includes Core OTP guard PR #1829 merged).
- Canonical full migrations tree digest: ae8866a92127743446892e5742d4b6ce2c5b9d23b5a85feed2febe77734683f6 (SHA256 of git ls-tree entries as computed by the staging candidate workflow).
- Target: pino-core-staging D1 a1eb92f1-66b8-4f03-a01b-73dfec1480f4, never prod.
- Starting ledger at audit: 117 scripts through 0116_workforce_shift_leader.sql.
- Expected terminal: 137 scripts through 0139_bo_shared_public_views.sql. Exactly 20 pending files; no files numbered 0130, 0131 or 0134.
- Manifest field authorized is deliberately FALSE, and STAGING_D1_APPROVED_MANIFEST_SHA256 must not be set until a separate explicit scoped Founder approval.

## Independent read-only and synthetic results
- Live staging query: both Shared Views tables ABSENT; PRAGMA foreign_key_check returned 0 rows; a Time Travel bookmark is readable (availability alone is not proven restore).
- Detached i5 source checkout at pinned Core SHA: staging-migration-synthetic-rehearsal.mjs applied 137/137 migrations to local in-memory SQLite. FK checks 0 at checkpoints 0116/0119/0129/0136/0139. Parent, student, guardian and active subscription synthetic rows survived, 1 each. 8/8 Node tests PASS.
- No live shared D1 mutation was performed in this verification. Local SQLite success does not prove data compatibility on live staging.

## Cross-domain risk matrix
- 0118: removes the existing workforce_teaching_timekeeping_requires_reconciled_sessions trigger. Timekeeping behavior changes for future writes; Workforce owner acknowledgement required.
- 0119: adds subscriptions.activation_requires_placement DEFAULT 0; replaces four plan/contract guard triggers and adds deferred activation guard. Subscription activation/contract behavior changes for future writes; Subscription owner acknowledgement required.
- 0120–0123: creates staff compensation/duty/roster structures and guards.
- 0124–0133: creates payroll period, daily override, settlement, extra time, decisions/adjustments and financial guard structures; 0133 replaces a settlement snapshot guard. Payroll owner acknowledgement required.
- 0135–0138: Pinoria TV config, replay, observation and shop records/guards.
- 0139: adds BO shared public views + audit tables used for persisted Saved Views.
- SQL inventory found no top-level direct INSERT/UPDATE/DELETE and no DROP TABLE, but replacing triggers affects real business behavior.

## Mandatory operator gates before shared D1 write
1. Explicit Founder approval on PAP-976 for THIS exact 20-file set and these cross-domain changes. Visual BO UI acceptance, ordinary PIC test deploy rights or CI green are not approval.
2. Shared staging D1 writer lease; FC1 serial staging coordination; no other candidate D1 migration jobs or writes. Obtain new ledger/schema/FK inspection and Time Travel bookmark directly before starting; verify a realistic restore and rollback plan accounting for whole-database rewind risk and no intervening user writes.
3. Submit a separate PR changing the pinned candidate manifest authorized to true AFTER Founder approval. Keep manifest tracked on Core origin/main; hash exact final bytes and set STAGING_D1_APPROVED_MANIFEST_SHA256 to that hash with authorized credential. No speculative hash or waiver.
4. Run the canonical workflow candidate-staging-migration-rehearsal.yml with candidate ID pap976-staging-0117-0139-20261024, manifest sha256, pinned Core source SHA and full migration-set digest. IMPORTANT: this workflow calls Wrangler D1 migrations apply --remote and WILL MUTATE LIVE staging. Its name does not make it a dry-run. No manual ALTER, no 0139-only jump, no fake ledger and no blind retry.
5. After admitted run require 137 ledger rows ending 0139, both Shared Views tables present, FK 0, safe read-only Core tests, migration/restore receipts, then coordinate version-pinned acceptance deploy with FC1. Merge is not deployment.

## Separate runtime outbound safety blockers
Core #1829 OTP guard is merged but not yet proven on the serving Core staging Worker. Team #846 email guard is merged, but last live Team staging Worker settings lacked APP_ENV=staging while retaining real send_email PINO_STAFF_PASSWORD_EMAIL, so guard was NOT proven active. Treat HOLD_OUTBOUND as independent of a schema-only migration: no notification/OTP/email/payment-triggering tests on shared staging until version/binding/behavior proven safe. Do not change global Access, production or FC1 BO UI as a migration workaround.

HOLD if ledger or hash drifts, any writer lease is unclear, FK is nonzero, prior version or recovery is unverified, admission hash cannot be matched, or Founder scope has not been explicitly granted.
