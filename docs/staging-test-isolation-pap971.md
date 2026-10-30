# PAP-971 — Staging test admission (metadata-only, fail-closed)

Owner: PAP-639 PIC. Separate code lane from PAP-879 BO UI and PAP-512 stage order. This tool does not execute HTTP tests, seed data, edit Cloudflare settings, deploy Workers, or authorize writes. It is an offline **necessary** precheck only; do not infer authentication, ACL, egress runtime suppression, or D1 safety from a green result.

## Why this is needed
A 2026-10-24 read-only Cloudflare API snapshot confirmed the staged Core, Team and Web service bindings resolve to pino-core-staging and isolated D1/R2 resources. However pino-team-os-staging still has PINO_STAFF_PASSWORD_EMAIL of type send_email, and pino-core-staging still has SPEEDSMS_ACCESS_TOKEN / ZALO-related bindings. Existing Core source sets staging PARENT_OTP_PROVIDER=speedsms, so triggering OTP routes might send real messages. The checker intentionally rejects write-test admission while those bindings remain: **HOLD_OUTBOUND**. No actual outbound attempt was made.

## Supported execution
Generate a **sanitized** snapshot from authenticated Cloudflare Worker settings (read only): one object with observedAt ISO timestamp, expectedStagingD1Id UUID, workers array with entries named pino-core-staging, pino-team-os-staging, pino-web-staging. Worker entries have bindings arrays of {type,name,service (service only), id (D1 only), bucket_name (R2 only), text (APP_ENV only)}. Do NOT copy any secret values, tokens, full plain_text values or PII into the snapshot.

Run:
    node --test scripts/staging-test-isolation-preflight.node-test.mjs
    node scripts/staging-test-isolation-preflight.mjs --snapshot /secure/staging-bindings.json read
    node scripts/staging-test-isolation-preflight.mjs --snapshot /secure/staging-bindings.json write

Outcomes: HOLD_ENVIRONMENT (read/write blocked due to missing/wrong worker, D1, R2 or Core service), HOLD_OUTBOUND (write-test blocked due to any obvious outbound binding), STATIC_PRECHECK_ONLY (metadata coherent but still not authorization). Process exit: 2 on hold, 1 on malformed input, 0 on static precheck.

## Separate runtime gates before any fixture write
1. Verify the staging snapshot is recent and correct against live Worker versions. Explicitly ensure no production Core/D1/R2 route.
2. Implement and test fail-closed outbound suppression in actual staging test execution (or use a dedicated isolated test Worker with no real email/SMS/Zalo/payment bindings). Never remove staging login/auth credentials from the existing Worker just to make this precheck green.
3. Verify anonymous, Founder, Manager and Staff API/ACL behavior with bounded **non-E2E** checks. Ensure productionMutation=false and no unauthorized network side effects.
4. After PAP-970 fixtures are created on isolated/sandbox infrastructure, require explicit Jira, resource locking, seeded synthetic data with idempotent teardown, serving SHA/version and backup/readback proof before shared staging writes.
5. Keep browser E2E off before Production ship under PAP-512. This static precheck is not an additional production merge/release gate.

Snapshot and report should stay outside source control. Source control contains only generic policy, unit tests and this runbook. Do not auto-wire this into shared CI or staging deploy until scoped owner approval and versioned integration plan are recorded.
