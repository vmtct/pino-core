# Staging integration runbook

Status: source-prepared only. Remote staging is not provisioned or deployable from this commit.

This runbook is the bounded execution order for the separately authorized F1P2 staging operation. It does not authorize resource creation, remote migration, deployment, secret installation, live Zalo delivery, or data mutation.

## Source contract and deployment gate

The canonical Worker contract is generated from `wrangler.jsonc` and contains `DB`, `MEDIA`, `STAFF_DOCUMENTS`, `MEMBER_MEDIA`, `APP_ENV`, `MEMBER_MEDIA_BUCKET_IDENTITY`, `ZALO_APP_ID`, `ZALO_PARENT_OTP_TEMPLATE_ID`, `ZALO_APP_SECRET`, and `ZALO_TOKEN_ENCRYPTION_KEY`.

Staging deliberately contains the invalid markers `F1P2_PROVISION_STAGING_D1` and `F1P2_CONFIGURE_ZALO_APP_ID`. Production has a separate `F1P2_CONFIGURE_PRODUCTION_ZALO_APP_ID` marker so the shared typed provider contract is explicit without installing an identity. They are not fake remote identities. `npm run verify:runtime-config` validates the source-prepared shape; `npm run deploy:staging` additionally rejects either staging marker and cannot proceed until both have been materialized. Do not bypass that deployment entry point.

The staging bindings are intentionally distinct:

- `DB`: future `pino-core-staging` D1 database.
- `MEDIA`: future `pino-media-staging` general-media bucket.
- `STAFF_DOCUMENTS`: future `pino-staff-documents-staging` private bucket, only if staff-document staging tests are needed.
- `MEMBER_MEDIA`: future `pino-member-media-staging` private bucket.

`MEMBER_MEDIA_BUCKET_IDENTITY` must equal the exact `MEMBER_MEDIA` bucket name. Protected-member delivery requires both values and never falls back to `MEDIA` or `STAFF_DOCUMENTS`.

## Future F1P2 execution order

1. Create the `pino-core-staging` D1 database and record its Cloudflare-issued UUID through the reviewed environment configuration workflow.
2. Create the required staging R2 buckets. Keep `pino-member-media-staging` private, disable `r2.dev`, attach no custom domain, expose it only through the Worker binding, and keep it distinct from every general-media bucket.
3. Replace the D1 provisioning marker and verify all four binding identities. Do not reuse production resource identities.
4. Materialize non-secret staging vars: `APP_ENV=staging`, the exact member-media bucket identity, the environment-specific numeric `ZALO_APP_ID`, and approved template ID `627390`.
5. Install `ZALO_APP_SECRET` and a 32-byte base64url `ZALO_TOKEN_ENCRYPTION_KEY` as Cloudflare secrets. Never put either value in source, command arguments, tracked files, logs, or SQL.
6. Apply migrations `0001` through `0036` in numeric order to the empty staging D1. Verify the migration ledger and integrity before continuing.
7. Deploy the exact reviewed Worker commit with `npm run deploy:staging`. Never deploy a Worker against a partially migrated schema.
8. Place the staging Worker behind Cloudflare Access or an equivalent private environment boundary. This boundary restricts staging reachability and does not replace application authorization.
9. Obtain the OA access token, refresh token, and access expiry through the approved provider/operator process.
10. From a private operator Worker bound to `ZaloOaOperationsControlPlane`, collect credentials interactively or from an operator secret store and pass them in memory to `execute` with operation `INITIAL_BOOTSTRAP`. Do not use shell arguments, repository JSON, tracked environment files, or SQL. The private service binding and its caller must be reviewed in F1P2; no public, MEMBER, BO, or TOS route may expose this operation.
11. Verify the result contains only `ACTIVE`, integration identifier, token version, and access expiry. Verify the canonical D1 row and audit event contain no plaintext credentials. A later `REAUTH_REQUIRED` state is recovered through the same private boundary with operation `REAUTHORIZE`; it cannot overwrite an `ACTIVE` state.
12. Seed only controlled synthetic or explicitly approved sanitized staging fixtures after the migration and bootstrap checks pass.
13. Run Parent/member, Open Studio, and protected-media smoke tests. Provider delivery must use template `627390` with the single template-data key `otp`.

If any resource, migration, private-boundary, configuration, or bootstrap check fails, stop before traffic or fixtures. No automatic fallback to development OTP, public media, production bindings, or direct persistence is permitted.

## Deferred work

`PRE_PRODUCTION_SECURITY_HARDENING` remains a later gate: Turnstile, Workers rate limiting, IP/contact throttling, CAPTCHA/WAF, and cost counters are not part of this private-staging source slice. Protected-media Staff ingest is also deferred; controlled object preparation remains an explicit cutover activity.

Production migration `0017` through `0036` and the matching production Worker deployment must occur in one separately approved coordinated maintenance window. This runbook does not authorize or define that production cutover.
