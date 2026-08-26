---
title: Workforce Staff Onboarding v1 Implementation Evidence
document_type: IMPLEMENTATION_EVIDENCE
feature_id: workforce-staff-onboarding
spec_status: APPROVED
implementation_status: PARTIAL
readiness_status: IMPLEMENTING
canonical_repo: pino-core
base_sha: 8e4f67c0525e0066fa9e11e16cf0b11e5bda816b
---

# Workforce Staff Onboarding v1 Implementation Evidence

## Implemented Core slice

- `ONBOARD_STAFF_RECORD_ONLY`, `ONBOARD_STAFF_WITH_ACCESS`, and `PROVISION_ACCESS_FOR_STAFF` are implemented by the cross-module `StaffOnboardingService`.
- Workforce and Access retain validation, normalization, persistence-preparation, and owning audit semantics through narrow module helpers.
- Access-enabled commands require one or more explicit active non-Founder roles and authorize `access.role.assign` for every requested scope.
- The coordinator authorizes BO entry plus the existing Staff/Access permissions before writes, allocates canonical UUIDv7 IDs, and performs one final `D1AtomicWriter.commit`.
- The private `POST workforce/staff-onboarding` BO service-binding contract maps authenticated input and returns only canonical result data. No public HTTP route was added.
- First verified Cloudflare Access login continues through `AccessService.resolvePrincipal`; onboarding creates an unbound email identity and no alternate login path.

## Schema and replay

Migration `0040_workforce_staff_onboarding_receipts.sql` adds the technical-only `workforce_staff_onboarding_commands` receipt table with a unique hashed idempotency key, request fingerprint, command type, successful result JSON, actor/request linkage, and creation time.

The success receipt commits in the same D1 batch as canonical Staff/Access state, owning-domain audits, and aggregate audit. Same-key/same-fingerprint replay returns the stored canonical result without duplicate state or audit; fingerprint mismatch conflicts; malformed or impossible receipts fail closed. The raw idempotency key is never persisted.

## Test and validation evidence

Focused integration coverage in `test/staff-onboarding.test.ts` proves the three command modes, staff-only graph exclusion, one/multiple roles and scopes, zero-role denial, Founder protection, missing/inactive roles, scope authorization denial, normalized-email and Staff link conflicts, missing/inactive/already-linked StaffMember failures, later provisioning without Staff recreation, durable replay/mismatch/integrity handling, same-key and uniqueness concurrency, injected atomic batch rollback boundaries, dependency failure, first-login subject binding, private/authenticated BO transport, public ingress denial, bounded response fields, and aggregate-audit PII/idempotency-key redaction.

Validation performed on the implementation branch:

- `npm ci` — passed; 164 packages installed, 0 vulnerabilities.
- `npm run types` — passed.
- `npm run migrate:local` — passed for the complete 0001..0040 chain after preserving the workspace's stale pre-existing local D1 state under `.wrangler/state/v3/d1-stale-before-workforce-onboarding-20260826`.
- `npm run verify` / equivalent post-rebase validation — passed: 63 test files and 552 tests, plus lint/typecheck, feature governance, 40-migration portability, fresh/representative 0001..0040 migration-chain verification, module boundaries, and runtime configuration.
- focused onboarding suite — 19 tests passed; commit-race regression suite — 3 tests passed.

## Independent pre-main review

Independent review found one P1 TOCTOU gap: Staff/role validity could change after preflight and before commit. The repair keeps ownership intact: Workforce owns the commit-time Staff active/missing guard, Access owns AccessUser/identity/role persistence, and the coordinator composes them into the same atomic D1 batch. Regression coverage now proves role archive, Staff deactivation, and Staff deletion cannot commit a partial or ghost Access graph. No unresolved P0/P1 finding remains in the reviewed Core slice.

## Self-audit

The approved spec/handoff were compared against the coordinator, module helpers, migration, BO transport, and tests. No unresolved P0/P1 drift was found in the implemented Core slice:

- no Notion Staff/User runtime read, import, mapping, provenance, or role inference exists;
- no roleless or Founder-role ordinary onboarding success path exists;
- Staff/Access graph, owning audits, aggregate audit, and receipt share one D1 batch;
- no sequential high-level mutator composition exists;
- no public Core administration ingress or direct Team OS D1 path was added;
- no pilot/allowlist/hidden rollout policy was introduced;
- no production deploy, production D1 mutation, real Staff provisioning, or Cloudflare Access policy change occurred.

## Remaining gates

- the separately bounded PINO Team BO consuming UI/contract integration and its repository validation;
- staging/private service-binding verification and production read-only aggregate readiness evidence;
- explicit `PROD_READY` review, Founder release authorization, production migration/deploy, and live verification.

Accordingly the registry records `PARTIAL` / `IMPLEMENTING`, not `LOCAL_INTEGRATED`, `STAGING_READY`, or `PROD_READY`.
