---
title: Workforce Staff Onboarding v1 Implementation Evidence
document_type: IMPLEMENTATION_EVIDENCE
feature_id: workforce-staff-onboarding
spec_status: APPROVED
implementation_status: PARTIAL
readiness_status: IMPLEMENTING
canonical_repo: pino-core
base_sha: 53e875a5ff6fff84c8528940d34dd92fcca57c61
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
- `npm run verify` — passed: 61 test files and 541 tests, plus lint, typecheck, feature governance, migration portability, fresh/representative migration-chain verification, module boundaries, and runtime configuration.
- focused onboarding suite — 19 tests passed.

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

- independent pre-main spec/code/migration/test review;
- the separately bounded PINO Team BO consuming UI/contract integration and its repository validation;
- staging/private service-binding verification and production read-only aggregate readiness evidence;
- explicit `PROD_READY` review, Founder release authorization, production migration/deploy, and live verification.

Accordingly the registry records `PARTIAL` / `IMPLEMENTING`, not `LOCAL_INTEGRATED`, `STAGING_READY`, or `PROD_READY`.
