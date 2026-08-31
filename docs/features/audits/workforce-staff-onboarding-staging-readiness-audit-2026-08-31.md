---
title: Workforce Staff Onboarding Staging Readiness Audit 2026-08-31
document_type: STAGING_READINESS_AUDIT
feature_id: workforce-staff-onboarding
spec_status: APPROVED
implementation_status: IMPLEMENTED
readiness_status: STAGING_READY
canonical_repo: pino-core
core_main_sha: 594b6af6f94b6607d0936ed2640dc636cde8e386
team_main_sha: 8408fb60fc7299790c094e17e5db81793ce668b9
---

# Workforce Staff Onboarding Staging Readiness Audit — 2026-08-31

## Verdict

**PASS — `IMPLEMENTED / STAGING_READY`.** Fresh current-main review found no unresolved P0/P1 drift across the Founder-approved spec, runtime handoff, Core implementation, Team consumer, automated tests, and staging evidence.

This verdict is non-production only. It does not authorize a production migration, Core or Team production deployment, real Staff onboarding, production Cloudflare Access policy mutation, or `PROD_READY`/`LIVE`.

## Reviewed authority and exact heads

- Feature: `WFM-ONB` / `workforce-staff-onboarding`.
- Core current main at audit: `594b6af6f94b6607d0936ed2640dc636cde8e386`.
- Team current main at audit: `8408fb60fc7299790c094e17e5db81793ce668b9`.
- Core staging lifecycle evidence used runtime SHA `b15e2012cbdbd3cb6fed9e89c47189526b56b395`.
- The Core diff from that staged runtime SHA to current main contains governance/docs/tooling only; no `src/`, `migrations/`, or `test/` runtime change invalidates the staged onboarding behavior.
- Team staging deployment is pinned to the exact current Team main SHA above.

## Spec → Core audit

The current implementation preserves the approved ownership and safety model:

- `StaffOnboardingService` is the cross-module coordinator; Workforce and Access remain the owners of their invariants.
- Access-enabled onboarding requires at least one explicit role assignment.
- `staff-access-provisioning.ts` rejects the protected Founder role and reasserts active/non-Founder role state at commit time.
- Staff active state, Access User, Cloudflare identity, role assignments, bootstrap Staff PIN credential, owning audits, aggregate audit, and idempotency receipt are composed into one final atomic D1 commit.
- The successful durable receipt intentionally omits `initialPin`; only the winning first command response can disclose the bootstrap PIN.
- Replay verifies canonical Staff, identity, assignment, and Staff PIN state before returning success.
- No Notion runtime reference exists in the reviewed onboarding coordinator, BO transport, Access provisioning, or Staff PIN service.
- No public Core admin route is introduced for onboarding.

No P0/P1 finding remains.

## First-login Staff PIN audit

The approved operator flow is present end to end:

1. Manager enters canonical Staff details plus email and explicit role/scope assignments in BO.
2. Core creates the Staff/Access graph and derives the temporary bootstrap PIN.3. The temporary PIN is returned only once and is not persisted in plaintext or stored in the replay receipt.
4. Cloudflare Access binds the first-login user to the verified email principal.
5. Staff PIN status reports `ROTATION_REQUIRED`.
6. Team `/staff-pin/change` requires the current bootstrap PIN and a distinct new six-digit PIN.
7. Successful rotation changes the canonical credential to `ACTIVE`; the old bootstrap PIN cannot become the normal credential.
8. Normal Staff PIN login remains bound to the verified Staff identity.

## Team consumer audit

Current Team main provides the bounded consuming surfaces:

- BO Staff onboarding uses `ONBOARD_STAFF_WITH_ACCESS` and does not let the Manager choose the Staff PIN.
- `/api/staff-pin/status` and `/api/staff-pin/change` forward only the verified Cloudflare/staging identity to Core.
- Production Staff PIN status remains fail-closed without Cloudflare Access.
- workers.dev staging identities are explicitly bounded and cannot activate on production hosts.
- Current Team validation passes with no lint errors, typecheck success, **160/160 tests**, and successful Next production build. Existing image/CSS warnings are outside WFM-ONB and non-blocking.

No P0/P1 finding remains.

## Core local validation

Fresh validation on the reconciled Core current-main worktree:

- focused WFM onboarding suites: **24/24 tests PASS**;
- `npm run types`: PASS;- full `npm run verify`: PASS;
- Vitest: **97/97 files, 713/713 tests PASS**;
- migration portability: **59 migrations PASS**;
- fresh/representative migration chain through `0059_workforce_staff_pin_rotation.sql`: PASS;
- module boundary, runtime environment, feature governance, drift protocol, and staging-governance checks: PASS.

The initial verify attempt on the fresh worktree failed only because generated Wrangler types were absent. After the repository-required `npm run types`, the complete verify gate passed; this is a worktree setup prerequisite, not a product defect.

## Core staging evidence

GitHub Actions run `33354237356` (`Workforce onboarding staging verify`) completed successfully against Core SHA `b15e2012cbdbd3cb6fed9e89c47189526b56b395`.

The successful job:

- re-ran exact source validation;
- verified staging perimeter and bindings;
- rejected migration catalog drift;
- applied pending migrations to staging only;
- uploaded/promoted the exact staging Core version;
- ran the private BO onboarding probe;
- reconciled TOS self-service staging Access;
- verified Team staging Workforce self-service reads;
- re-verified the staging perimeter;
- reported staging PASS.
The staging probe covers one-time bootstrap disclosure, forced rotation, old/wrong PIN rejection, official PIN success, plaintext non-persistence, Access-principal binding, audit evidence, selector resistance, and surrounding Workforce regressions.

## Team staging evidence

GitHub Actions run `33361455971` (`Workforce Team staging deploy`) completed successfully against exact Team SHA `8408fb60fc7299790c094e17e5db81793ce668b9`.

The successful job:

- re-ran exact Team source validation;
- built the OpenNext staging artifact;
- asserted the Workforce staging-only boundary;
- deployed the exact Team source to the staging Worker;
- verified active staging-version provenance;
- smoked Workforce BO and TOS staging surfaces;
- reported staging PASS.

Earlier Team WFM PR validation also records the dedicated synthetic Staff fixture for reset-required detection, forced PIN rotation, replay rejection, and normal TOS entry. Production configuration and Access policy remained unchanged.

## Handoff checklist result

Fresh audit result against the handoff's independent-review checklist:

- no Notion Workforce identity import/runtime path: **PASS**;
- no roleless access-enabled success path: **PASS**;- Founder protections intact: **PASS**;
- complete access graph and Staff PIN bootstrap commit atomically: **PASS**;
- command receipt cannot claim success without canonical graph integrity: **PASS**;
- retry/replay cannot duplicate Staff/User/role state or re-disclose the temporary PIN: **PASS**;
- direct rollout introduces no hidden pilot policy: **PASS**;
- staging-only fixture and production-host boundaries remain explicit: **PASS**;
- production verification remains separately gated and includes the existing production aggregate-readiness/read-only probe path: **PASS as plan, not executed as a release gate**.

## Remaining production gates

`STAGING_READY` is the correct ceiling for this audit. Before `PROD_READY` or any live rollout, WFM-ONB still requires the explicit production release sequence defined by governance, including production aggregate/read-only readiness evidence, exact release SHA review, production migration/deploy authorization, post-deploy verification, and Founder release authority where required.

No production mutation or deployment was performed by this audit.
