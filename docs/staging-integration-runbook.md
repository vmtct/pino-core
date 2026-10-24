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

## Governed runtime-secret bootstrap

The staging-only workflow `.github/workflows/staging-runtime-secret-bootstrap.yml` is the canonical create-if-absent operator for `STAFF_REGISTRATION_PII_KEY`, `PRACTICE_PUBLICATION_HMAC_KEY_V1`, and `CENTER_NETWORK_AGENT_TOKEN`. It may run only for an exact current merged Core `main` SHA with successful main CI, the explicit issue confirmation `CONFIRM: SET_STAGING_RUNTIME_SECRETS`, and one or more unique `SECRET: <NAME>` lines drawn from that exact allowlist. Only requested names are required or materialized; unrequested names are reported `NOT_REQUESTED` and remain untouched. All workflows that mutate versions or serving state for `pino-core-staging` share the repository concurrency group `pino-core-staging-worker-mutation` with `cancel-in-progress: false`, so GitHub serializes those mutation regions across workflow families. The operator reads secret **names from the latest uploaded Worker version** before mutation, never rotates an existing binding, revalidates current Core `main` immediately before the mutation boundary and at postflight, materializes all requested+missing names in one versioned secret-bulk operation, and verifies every requested name on that exact resulting latest version, verifies the staging ingress perimeter separately, and proves the active staging deployment version is unchanged after versioned secret materialization. It does not authorize production mutation.

`STAFF_REGISTRATION_PII_KEY` and `PRACTICE_PUBLICATION_HMAC_KEY_V1` are generated as fresh 32-byte random values only when absent. Existing values must not be rotated implicitly because encrypted registration payloads and publication certificates depend on stable key material.

`CENTER_NETWORK_AGENT_TOKEN` is a Center-scoped credential source, never an unscoped global bearer. The current single-Center staging deployment keeps the existing raw token and binds it to canonical Center key `can-tho` through `CENTER_NETWORK_AGENT_CENTER_KEY`; a multi-Center deployment must instead store a JSON object mapping canonical `center_key` values to distinct tokens in the same secret binding. A token for one Center must never authorize heartbeat mutation for another Center.

When a request targets a missing `CENTER_NETWORK_AGENT_TOKEN`, an authorized operator on the actual staging Center-agent host must first create one fresh token once, persist it only in the agent's protected local environment store (mode `0600`) as `PINO_CENTER_NETWORK_AGENT_TOKEN`, and seed the same value into the GitHub Actions source secret `PINO_STAGING_CENTER_NETWORK_AGENT_TOKEN` through stdin without printing it. The procedure must refuse either pre-existing sink, remove newly written local material if GitHub storage fails, and never rotate or reconcile an existing credential implicitly. Existing Center credential values must not be rotated implicitly. Requests that target only unrelated allowlisted secrets do not require Center-agent custody and cannot create or change `CENTER_NETWORK_AGENT_TOKEN`. When requested, the workflow materializes the exact source value into Core as `CENTER_NETWORK_AGENT_TOKEN`; it never reads the Worker secret back. Any later rotation, multi-Center credential map change, or recovery from a partially pre-existing state requires a separate coordinated operator.

## Governed Founder local-password recovery

The staging Founder credential must always originate from authorized external custody. `.github/workflows/staging-founder-auth-secret-bootstrap.yml` therefore refuses to create or replace a clean-reset Founder bootstrap password unless `STAGING_FOUNDER_RECOVERY_PASSWORD` is available from that custody source; it must never generate a random password that is written only to non-retrievable Worker secret bindings and then discarded.

After a PRE_GA clean reset, the bootstrap operator first proves that no `founder-v1` bootstrap row exists. Any existing row blocks bootstrap mutation and routes the operator to governed recovery instead, preserving one-way Founder authority. Because Cloudflare secret-version mutation does not expose an explicit predecessor pin and secret values are irretrievable, clean-reset identity must not be inferred from the latest Worker version. Production must instead mirror the authorized Founder email into dedicated staging transport secret `PINO_STAGING_SOURCE_PINO_BOOTSTRAP_FOUNDER_EMAIL` and provide one non-secret `FOUNDER_EMAIL_CUSTODY_REF` in the Founder execution issue. The operator writes that explicit email source and the externally-custodied `STAGING_FOUNDER_RECOVERY_PASSWORD` together on one new non-serving version. Source mirrors are transport, not identity/custody authority, and neither value may be invented by the workflow. It rechecks current Core `main` and the latest-version chain around mutation, proves the active deployment and ingress perimeter remain unchanged, and proves D1 still has no Founder bootstrap row afterward. This secret-only step does not exercise current-main runtime or create privileged Founder state. Current-main staging runtime exercise remains gated by the remaining runtime-secret prerequisites, including the governed Center-agent credential path.

The canonical post-reset Core runtime evidence workflow is `.github/workflows/open-studio-core-staging-deploy.yml`. Its Founder-authored execution issue must bind the exact current `CORE_SHA`, `CONFIRM: DEPLOY_OPEN_STUDIO_CORE_STAGING`, exactly one `FOUNDER_BOOTSTRAP_ISSUE`, and exactly one `RUNTIME_SECRET_BOOTSTRAP_ISSUE`. The Founder receipt must be a trusted latest `github-actions[bot]` PASS from `[GPT] Staging Founder auth secret bootstrap` on the same SHA and expose exactly one resulting non-serving Worker version. The runtime-secret receipt must be a later trusted latest PASS from `[GPT] Staging runtime secret bootstrap` on the same SHA and target only `CENTER_NETWORK_AGENT_TOKEN`. Runtime evidence rejects any later Worker-version drift: when the Center token was already present, the Founder bootstrap version must still be latest; when the Center token was created, the exact `staging-runtime-secrets-<sha12>-<issue>` version must be latest. It also requires the external Founder and Center source secrets to remain available, proves staging D1 still has zero Founder rows using SELECT-only metadata, and requires the exact receipt-chain version to contain the complete current staging binding inventory including `PRACTICE_PUBLICATION_HMAC_KEY_V1` and `CENTER_NETWORK_AGENT_TOKEN` before traffic promotion. Immediately before the Founder runtime probe it re-reads exact Core main and repeats the zero-Founder SELECT-only proof. That read narrows the window but is not attribution by itself: the reviewed `StaffPasswordControlPlane.login()` must return `founderBootstrapCreated=true` and `founderPasswordCredentialCreated=true`, and the strict post-reset probe rejects any race/pre-existing state where either flag is false.

After promotion, the runtime evidence workflow invokes the canonical Staff-password control plane with the externally-custodied Founder email/password. The existing first-Founder path uses the canonical atomic Founder-state and password-credential writes; strict runtime attribution requires this same reviewed invocation to report creation of both, so a competing or pre-existing creator cannot be accepted as clean-reset evidence. The workflow does not create a second bootstrap authority. It then reuses the Workforce onboarding probe to generate synthetic staging Staff credentials scoped to the run, persists the handoff only in the runner temp directory with mode `0600`, and uses that handoff for the Open Studio BO probe. Persistent `PINO_STAGING_STAFF_EMAIL` / `PINO_STAGING_STAFF_PASSWORD` GitHub secrets are not part of this production-critical runtime-evidence path. If a runtime probe fails after Founder/Staff evidence rows may have been created, the prior Worker serving version is restored and Production must perform a fresh governed PRE_GA staging reset before retrying runtime evidence.

For an already-bootstrapped staging Founder whose current password is unknown, `.github/workflows/staging-founder-auth-recovery.yml` is the governed reconciliation operator. The request must bind an exact current merged Core `main` SHA with successful main CI, an explicit `RECOVERY_REF`, and `CONFIRM: RESET_STAGING_FOUNDER_PASSWORD`. The operator first proves whether the externally-custodied `STAGING_FOUNDER_RECOVERY_PASSWORD` is already canonical by performing Team staging login/status against the current clean active Core version. If that proof succeeds, it emits an `ALREADY_CANONICAL` PASS without mutating credential material or creating a recovery audit event. Otherwise it temporarily materializes `PINO_FOUNDER_RECOVERY_PASSWORD` plus `PINO_FOUNDER_RECOVERY_REF` on a staging-only Core version, promotes that exact version, proves login and session identity through Team staging, verifies exactly one `ACCESS_FOUNDER_PASSWORD_RECOVERED` audit event for the reference, and then removes the recovery bindings from the active serving version. Both modes bind the exact current Core SHA and report one clean active Core version with no recovery bindings.

The runtime recovery path is staging-only, canonical-Founder-only, ref-bounded, session-revoking, and idempotent for a consumed recovery reference. Audit payloads may contain the non-secret recovery reference but never the password. A failed recovery operator restores the previous staging Core serving version when traffic changed. Neither Founder bootstrap nor Founder recovery authorizes any production Worker, production D1, route/domain, Access-policy, or production-secret mutation.

## Governed initial Center bootstrap

Before enabling the Center-network heartbeat path in staging, the canonical initial Center must exist with key `can-tho`, display name `Cần Thơ`, timezone `Asia/Ho_Chi_Minh`, and active status. `.github/workflows/staging-initial-center-bootstrap.yml` is the staging-only exact-current-main operator for this prerequisite. It requires a newly opened Founder-authored execution issue with one exact current `CORE_SHA`, `CONFIRM: BOOTSTRAP_STAGING_INITIAL_CENTER`, merged-PR provenance, and successful exact-main push CI, then revalidates all authority immediately before the D1 write. The governed command reuses the canonical Center owner meaning and commits the absent-to-created Center, one receipt keyed by Core SHA plus Founder issue, and `PLT_STAGING_INITIAL_CENTER_BOOTSTRAPPED` in one D1 batch. Same-receipt retries replay, fingerprint mismatch and semantic conflicts fail closed, concurrent losers re-read the winning canonical state, and an already-correct Center is a non-mutating PASS with no duplicate creation audit. The operator never targets production.

## Staging preview exception (PAP-512)

The normal execution order above applies to **Functional Staging** only when the candidate needs pending schema. For **UI Preview Staging** on isolated/fixture-backed staging Workers, do not run or wait for D1 migrations. Follow the two-lane admission/acceptance SOP in [Staging environment governance](staging-environment-governance.md); never claim real Core read/write acceptance from UI previews. Production policy is unchanged.
