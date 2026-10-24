# PAP-973 — Injected test-only egress denial

PIC: PAP-639, independent from FC1 BO UI. This is a **local Vitest / disposable-test harness capability**, not a change to the serving staging Core or Team OS Workers. It does not remove or rotate staging login/auth credentials, edit Cloudflare Access, or alter production.

## What this patch proves

The helper `test/support/staging-test-egress-boundary.ts` accepts only `environment=staging`, `target=disposable-test`, `worker=local-vitest`, `database=memory-only`, a 40-character source SHA and an empty/safe binding inventory. Real D1/R2/service/secret_text/send_email bindings or names such as SpeedSMS/Zalo/Stripe reject immediately.

All injected HTTP, fake-email and fake-payment ports reject before any real physical send. The bounded receipt contains counts by channel but no user destination, OTP, token or payload. No global fetch interception is claimed.

`test/staging-test-egress-boundary.test.ts` uses **the actual Core provider implementation** for SpeedSMS Parent OTP composition and the actual Zalo template adapter, with explicitly injected denial fetcher. It also exercises fake email/payment ports and rejects accidental staging/production resource bindings.

The tests were run in an isolated git worktree on i5 using the existing Vitest setup and shared dependency cache. 2026-10-24 targeted result: 5 passed, 0 failed.

## What this patch does NOT prove

- It does not prove that all outbound code paths in the deployed Core/Team/Web staging Workers are guarded. The Team OS send_email binding is outside this Core test patch and still exists.
- It does not verify production or shared staging ingress, anonymous/Founder/Staff ACL, login, password recovery, Cloudflare Access policies, or actual read/write/readback.
- It does not authorize shared staging D1 seed, migrations, Worker deploy, Cloudflare resource creation or a production release.
- It does not run E2E or bypass PAP-512's no-pre-production-E2E rule.
- The receipt's zero physical dispatch count applies only to **this injected test boundary**. The global Worker runtime may contain uninstrumented senders.

## Follow-up gates before fixture-based integration writes

1. Inventory and gate **all** Core/Team/Web outbound providers, including Team staff-password email, Zalo OA, SpeedSMS, payment and any generic fetch-based webhook.
2. Choose an isolated disposable test service/DB with explicit resource lease and egress-deny policy; don't change shared staging's Founder login solely to accommodate tests.
3. Reuse PAP-197 (fixture mutation lifecycle), PAP-198 (typed API/ACL receipts) and PAP-200 (safe mailbox and reset token controls) rather than reinventing a harness.
4. Run anonymous/Founder/Manager/Staff negative ACL checks with synthetic identities and no real provider credentials. Record zero side effects, test namespace, exact source SHA and cleanup.
5. Only after PAP-969 migration/data recovery and PAP-971 external binding/egress admission are independently proven should a separately admitted child execute **write** tests on staging.
6. No production changes, no merge/deploy/release gate without ordinary PAP-184/PAP-507/PAP-512 authority.

Run targeted test on a clean Core checkout:
```
npx vitest run test/staging-test-egress-boundary.test.ts
```
