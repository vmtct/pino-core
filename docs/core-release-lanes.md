# Core release lanes — PAP-1045

Founder directive (2026-10-27): **Staging CD automatic; Production release manual.**

## Canonical entrypoints

| Environment | Canonical workflow | Trigger | Mutation |
|---|---|---|---|
| Core Staging | `.github/workflows/candidate-staging-deploy.yml` (Staging CD) | Successful CI on **main**; optional Founder-only manual catch-up | Staging D1 and Staging Worker only |
| Core Production | `.github/workflows/core-production-release.yml` (Core Production Release) | Founder-authored, exact-candidate release request issue | Production only after dedicated recovery and permit |

No ordinary push or CI completion is permitted to mutate Production. Do not create unconditional scheduled/auto-deploy paths to Production.

### Staging CD conditions

- Immutable source SHA is exactly current `main`, with trusted same-SHA main-push CI.
- GitHub workflow serialization uses `pino-core-staging-d1-mutation`; do not bypass this shared staging writer slot.
- Validate Cloudflare staging Worker and D1 UUID/bindings; reject accidental Production binding or stale source.
- Validate stage D1 migration ledger as an **exact ordered prefix** of source files. Only automatically apply additive migration statements from the CD-safe allowlist. Unsupported DDL or any DML requires separately admitted migration, not CI-based override. Legacy `0141` drop-trigger exception is narrowly named.
- Capture D1 Time Travel bookmark **before** staging migration and retain hashed receipt. Verify FK before and after; check invariant counts and recorded unit balance. Never silently auto-restore D1 after unrelated writes.
- Deploy worker only after D1 readback; require previous 100% version CAS, current main SHA, exact message, 100% new traffic and D1 smoke. On deploy smoke failure roll back **only this deployment**, conditional on unchanged active version.
- Stage CD may **hold** at an unsafe migration or missing Cloudflare credential. This is expected fail-closed behavior, not permission to disable guards.
- No synthetic Enrollment or destructive legacy Student/Subscription cleanup is a CD side effect. `PAP-1020` Production Center mapping remains a separate manually approved backfill.

### Retired duplicate mutation workflows (disable in GitHub Actions, retain history)

Staging:
- `.github/workflows/open-studio-core-staging-deploy.yml`
- `.github/workflows/pap719-core-staging-one-shot.yml`
- `.github/workflows/pap901-staging-core-once.yml`

Production:
- `.github/workflows/a-d-core-production-release.yml`
- `.github/workflows/train2-wfm-onb-core-production-release.yml`
- `.github/workflows/wfm-onb-core-production-candidate-release.yml`

These are not canonical ongoing CD entrypoints. Their historical workflow files and receipts are retained for audit and potential controlled recovery, but their trigger status should be `disabled_manually`. Do not disable independent read-only evidence, diagnostics, security denial, migration recovery or watchdog workflows simply because their titles mention Staging/Production.

## Initial adoption and recovery

1. Run CI and verify this workflow's exact SHA and tests.
2. Merge the CD change under usual governance. Disable duplicate deploy entrypoints, enable canonical Staging CD, confirm GitHub workflow states readback.
3. Execute one Founder-only `workflow_dispatch` catch-up if the merge's main CI completed before activation. Subsequent merges deploy automatically after main CI PASS.
4. Confirm D1 Staging `0141→0142` readback, matching Worker version/message, 100% traffic, FK=0, retained recovery/release artifacts, and cross-Center negative authorization checks. Production remains untouched.
5. Any migration guard hold or deployment error must be triaged under PAP-1045; do not run a legacy bypass workflow. To recover the worker, use recorded `previousVersionId`. D1 Time Travel restoration requires a separately authorized exclusive-writer recovery decision.
