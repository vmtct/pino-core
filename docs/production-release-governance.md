# Production Release Governance

## Purpose

`main` is the reviewed source line. It is not production authorization by itself.

A production Core release is allowed only through `.github/workflows/core-production-release.yml` and only after explicit Founder approval. The release operator deploys one exact commit; it never selects an implicit latest build.

## Risk-class release path

Before production release planning, resolve the feature through `npm run release:plan -- --feature <FEATURE_CODE>`. The resulting Class A/B/C evidence is additive to the exact-SHA production boundary below.

- Class A: no staging requirement; release may proceed from reviewed/validated source to explicit production promotion and smoke.
- Class B: ephemeral staging smoke must pass for the exact release candidate or an evidence-equivalent immutable artifact.
- Class C: full staging E2E and production preflight must pass before controlled promotion.

Unclassified features resolve to Class C and must be explicitly classified before `PROD_READY`/`LIVE`. Production release remains explicit even for Class A. A planned off-hours maintenance window may reduce availability risk, but it never replaces exact artifact identity, rollback readiness, or post-release smoke.

## Current repository constraint

The repository is private and the current GitHub repository/plan combination does not provide enforceable branch protection or repository rulesets for `main`. `main` therefore cannot currently rely on GitHub-hosted required checks to block a direct push.

Until repository-level enforcement becomes available, production safety is compensated at the release boundary. A commit is releasable only when all of the following are true at release time:

1. the request is created by the Founder account `vmtct` with the exact title `[GPT] Core production release`;
2. the issue body contains exactly one full 40-character `CORE_SHA` and the explicit token `CONFIRM: RELEASE_PRODUCTION`;
3. `CORE_SHA` equals the current `main` HEAD when the workflow runs;
4. that exact SHA is proven by GitHub to be a merged pull request into `main`;
5. the `CI` workflow has a completed successful run for that exact SHA on `main`;
6. the workflow re-runs locked local validation against the exact checked-out SHA before any Cloudflare mutation;
7. production perimeter checks pass before version upload and again after traffic promotion.

A direct-pushed `main` commit therefore cannot be released through the governed path even if its CI later succeeds.

## Founder release request

Create an issue with this exact title:

```text
[GPT] Core production release
```

Use this body shape:

```text
CORE_SHA: <40-character current main SHA>
CONFIRM: RELEASE_PRODUCTION
```

If `main` advances before the workflow validates the request, the request fails closed. Create a new release request for the new reviewed SHA instead of reusing or editing a stale approval.

## Release behavior

The workflow:

- checks out the exact approved SHA;
- runs `npm ci`, generated types, local migrations, and the full repository verify suite;
- verifies the production runtime contract;
- reads the currently active 100% Core Worker version for rollback;
- verifies critical runtime-managed bindings remain present;
- requires `pino-core` to have no custom domain and keeps `workers.dev` plus preview URLs disabled;
- uploads a tagged Worker version without changing traffic;
- verifies the uploaded version metadata and bindings;
- promotes only that verified version to 100%;
- restores the previous 100% version if a post-mutation verification fails.

This operator does **not** run D1 migrations, change application data, attach routes, attach custom domains, or authorize downstream ingress changes.

## Separation from data migration

Notion-to-D1 migration operators and production Worker release operators remain separate. A Wave migration may require its own Founder-authorized D1 mutation workflow and reconciliation evidence. Merging migration code to `main`, or releasing Core code, does not by itself authorize production D1 writes.

## Legacy retirement

The Arrival v0 production deployment workflow was candidate-specific and pinned a historical Core SHA. Once this generic gate lands on `main`, the Arrival v0 deploy workflow is retired so there is only one governed Core production release path.

## Future hardening

When GitHub branch protection or rulesets become available for this private repository, enable them for `main` and require the `CI` check before merge. Keep the production exact-SHA, merged-PR provenance, Founder approval, and CI revalidation gates even after repository-level protection is enabled.

## Governed production D1 migration wave 0060-0077

Production schema advancement from exact migration `0059` through exact canonical migration `0077` is intentionally separate from Worker release. It is authorized only by `.github/workflows/core-production-migrations-0060-0077.yml` using a Founder-created issue titled `[GPT] Core production migrations 0060-0077` with:

```text
CORE_SHA: <40-character current main SHA>
CONFIRM: APPLY_PRODUCTION_MIGRATIONS_0060_0077
```

The operator fails closed unless the approved SHA is current merged-PR `main` with successful exact-main CI, production D1 is exactly at `0059` (or already exactly complete through `0077`), and local migration files contain the exact reviewed `0060`-`0077` chain. Later migrations may exist on current `main`, but the operator copies only these 18 reviewed files into an isolated Wrangler migration directory so they cannot be applied by this wave. It re-reads both `main` and the production migration ledger immediately before mutation, applies through Linux-native Wrangler, then verifies exact `0077` ledger completion, preserves row counts across pre-existing load-bearing tables rebuilt by 0062/0077, and runs `PRAGMA foreign_key_check`. Merging the operator does not execute it and does not authorize a Worker production release.

## Governed production D1 migration 0078

Migration `0078_workforce_staff_duty_f1.sql` is a separate post-0077 production schema operator. It is authorized only by `.github/workflows/core-production-migration-0078.yml` using a Founder-created issue titled `[GPT] Core production migration 0078` with:

```text
CORE_SHA: <40-character current main SHA>
CONFIRM: APPLY_PRODUCTION_MIGRATION_0078
```

The operator requires current merged-PR `main` with successful exact-main CI and a production migration ledger that exactly matches the checked-out canonical `{id, filename}` sequence from `0001` through `0077` (or through `0078` idempotently); gaps, duplicate migration numbers, renamed files, wrong D1 ids, extra rows, or out-of-order rows fail closed. Immediately before mutation it re-reads both `main` and the full ordered production ledger, then isolates only `0078_workforce_staff_duty_f1.sql` for the canonical D1 migration mechanism. Postflight requires exact `0078`, `PRAGMA foreign_key_check` PASS, both WFM-DUTY F1 tables, all four reviewed triggers, and both reviewed indexes. The newly created tables must remain empty immediately after the schema change. The operator never deploys Core runtime, changes routes/domains/secrets, or authorizes unrelated application-data mutation. Production Train retains runtime release authorization after the migration completes.


## Production runtime secret bootstrap gate

Core production promotion is fail-closed on one exact governed production-secret bootstrap operation. A `[GPT] Core production release` issue must include exactly one `PRODUCTION_SECRET_BOOTSTRAP_ISSUE: <positive integer>` in addition to the exact current `CORE_SHA` and `CONFIRM: RELEASE_PRODUCTION`. The referenced issue must be Founder-authored in `vmtct/pino-core`, titled `[GPT] Production runtime secret bootstrap`, bind the same exact Core SHA, and contain `CONFIRM: SET_PRODUCTION_RUNTIME_SECRETS`.

The bootstrap operator is `.github/workflows/production-runtime-secret-bootstrap.yml`. It is the sole workflow permitted to write commit statuses. It never invents durable production secret material: each missing required binding is create-if-absent only from `PINO_PRODUCTION_SOURCE_<BINDING>` backed by externally retrievable custody and exactly one non-secret `CUSTODY_REF_<BINDING>` authorization line. Existing bindings are immutable to the operator. The operation must preserve the active serving Worker version and never mutate production D1, routes, domains, application data, or traffic.

The operation identity is SHA-256 over the exact UTF-8 serialization `v1\n<CORE_SHA>\n<bootstrap-issue-number>\npino-core\nproduction` with no trailing newline. Step receipts use `pino/psb/v1/<hash>/s/<NN>` and cannot authorize release. The terminal context is `pino/psb/v1/<hash>/t`. Production release accepts only the newest exact-context status when it is a trusted `github-actions[bot]` PASS from a completed successful `issues` run of the canonical bootstrap workflow on the exact Core SHA, with Founder actor/triggering actor and matching append-only PASS evidence in the referenced bootstrap issue. A newer HOLD, untrusted status, missing/mismatched run, missing custody evidence, or missing required secret name blocks traffic promotion even if an older PASS exists.

Current required production secret names are `PARENT_PIN_PEPPER`, `STAFF_PIN_PEPPER`, `STAFF_PASSWORD_PEPPER`, `PINO_BOOTSTRAP_FOUNDER_EMAIL`, `PINO_BOOTSTRAP_FOUNDER_PASSWORD`, `STAFF_REGISTRATION_PII_KEY`, and `PRACTICE_PUBLICATION_HMAC_KEY_V1`. The bootstrap PASS records its immutable final Worker version identity. The release operator requires that exact version to remain the latest predecessor immediately before candidate upload, then proves the upload changed the version inventory only by the one attributable candidate transition (plus at most the canonical rolling-window eviction). It rechecks all names on the uploaded version before traffic changes; ambient/latest secret inheritance without the exact bootstrap predecessor is not release authority.

## Temporary PRE_GA_RESETTABLE production reset boundary

Founder issue `#600` declares the current production lifecycle `PRE_GA_RESETTABLE`: current production application data is disposable/mock until a later explicit Founder durability decision. This does not make `production` generally disposable; the reset authority exists only while the live Founder decision remains active and canonical.

The shared reset primitive is `ops/pre-ga-reset.ts`, but environment authority is split across exact isolated configs and workflows. Before production, `.github/workflows/pre-ga-staging-reset-rehearsal.yml` must successfully rebuild canonical staging D1 on the exact merged Core SHA. A newly opened Founder-authored staging issue titled `[GPT] PRE_GA staging reset rehearsal` contains:

```text
CORE_SHA: <40-character current merged main SHA>
TARGET_ENVIRONMENT: staging
D1_DATABASE_NAME: pino-core-staging
D1_DATABASE_ID: <exact canonical staging D1 UUID>
FOUNDER_DECISION_ISSUE: 600
CONFIRM: REHEARSE_PRE_GA_STAGING_RESET
```

The staging rehearsal independently proves current main, merged-PR provenance, exact-main CI, exact staging D1 binding, and active #600 authority. It captures a staging D1 Time Travel bookmark, resets only staging, rebuilds exact `0001..0080`, verifies the exact migration ledger and `PRAGMA foreign_key_check`, and bootstraps canonical `can-tho`. Failure after mutation attempts in-place restore to that staging bookmark. Success leaves staging on the clean/current model for subsequent exact-candidate runtime staging verification.

Only after staging rehearsal, fresh runtime staging evidence, and PRE_PROD debt recheck may Production open `[GPT] PRE_GA production reset release`. The production issue contains exactly one of each:

```text
CORE_SHA: <40-character current merged main SHA>
TARGET_ENVIRONMENT: production
D1_DATABASE_NAME: pino-core-prod
D1_DATABASE_ID: <exact canonical production D1 UUID>
FOUNDER_DECISION_ISSUE: 600
STAGING_RESET_RUN_ID: <successful canonical staging rehearsal run id for this exact CORE_SHA>
STAGING_CORE_RUNTIME_RUN_ID: <successful canonical post-reset Core staging deploy run id for this exact CORE_SHA>
CONFIRM: RESET_PRE_GA_PRODUCTION
```

`.github/workflows/pre-ga-production-reset.yml` independently proves current main, merged-PR provenance, exact-main CI, the exact production D1 binding, active #600 authority, the referenced staging rehearsal run, and one later canonical Core staging runtime run. The reset run must be the canonical staging-reset workflow on the same Core SHA with its `reset` job successfully completed. The runtime run must be `.github/workflows/open-studio-core-staging-deploy.yml`, use the same Core SHA, complete successfully after the reset rehearsal, and contain one successful `deploy` job; skipped, older, pre-reset, or unrelated issue-triggered runs are not evidence. A production reset authorization is one-shot: workflow re-runs are rejected, and a terminal `PRE_GA_PRODUCTION_RESET: **PASS**` receipt on that issue blocks both authorization and the final pre-mutation gate. Production reset, Core release, production secret bootstrap, and the remaining canonical Core production migration workflows share the `pino-core-production` concurrency group so these mutation paths cannot overlap.

The canonical runtime run is itself fail-closed on the clean-reset credential chain. Its execution issue must reference one exact-SHA Founder bootstrap receipt and one later exact-SHA Center runtime-secret receipt. The runtime workflow independently revalidates both Founder-authored receipt issues, requires the newest trusted `github-actions[bot]` terminal evidence for each to be PASS, proves the Center receipt targets only `CENTER_NETWORK_AGENT_TOKEN`, and fences the exact latest non-serving Worker version against those receipts before uploading or promoting the exact Core SHA. It requires clean Founder D1 state immediately before runtime exercise, externally retrievable Founder/Center source material, the full current staging binding inventory, and no main/latest/active-version drift across preflight, upload, and promotion. Runtime success materializes canonical Founder through the existing first-local-password login primitive and must prove attribution from that reviewed runtime: the private login result must report that this invocation created both the `founder-v1` bootstrap state and its local-password credential. A concurrent/pre-existing bootstrap therefore fails evidence even if the same governed credential can authenticate. It then creates only synthetic staging Staff for the probe and records no persistent probe password in GitHub secrets. A failed runtime probe may leave staging-only Founder/Staff evidence data; such a failure requires a fresh governed staging reset before a later runtime run can become production-reset evidence.

Before production mutation the operator records a Cloudflare D1 Time Travel bookmark. Production D1 snapshot/reset/migration calls use the dedicated `CLOUDFLARE_D1_PRODUCTION_WRITE_TOKEN`; the broader Worker/API mutation token is outside this reset boundary. It keeps the canonical D1 resource/binding in place, atomically removes disposable user schema through the isolated production D1 binding, applies exact `0001..0080`, verifies the exact migration ledger plus `PRAGMA foreign_key_check`, and bootstraps canonical `can-tho` through Center-owned semantics. Any failure after the mutation boundary attempts in-place Time Travel restore and leaves runtime promotion on HOLD until Production reconciles state.

The reset operator does not set production secrets, create Founder credentials, seed Staff, deploy Core, promote Team/Web, or change routes/domains. Those remain separate release steps. A later Founder declaration of `LIVE_DURABLE` supersedes this temporary boundary. The canonical monotonic transition is `.github/workflows/production-live-durable-latch.yml`, invoked by Founder with the exact `DECLARE_LIVE_DURABLE` confirmation from current `main`. It creates `.github/pino/live-durable-latch.json` in a non-force fast-forward commit whose parent is the exact checked source; PRE_GA gates reject if any commit touching that latch path exists in reachable `main` history. The #600 `Production is explicitly **LIVE_DURABLE**` comment remains immediate human-readable revocation evidence, but editing or deleting that mutable comment cannot restore PRE_GA authority after the Git-history latch exists. At that point #600 no longer satisfies the execution gate and production returns to compatible forward migration/recovery semantics.
