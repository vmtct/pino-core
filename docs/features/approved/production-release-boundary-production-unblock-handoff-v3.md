---
title: Production Release Boundary Production Unblock Handoff v3
document_type: IMPLEMENTATION_HANDOFF
feature_id: production-release-boundary
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved bounded production-unblock implementation for Core #578 and #579
parent_spec: docs/features/approved/production-release-boundary.md
---

# Production Release Boundary Production Unblock Handoff v3

## Purpose

Re-open PLT-RELEASE implementation only for the two release-critical gaps discovered by Production Train after PRE_PROD code debt was cleared: governed staging initial Center bootstrap (#578) and governed current production secret bootstrap/release gating (#579).

## Scope

- add a staging-only exact-current-main operator that invokes the existing `ensureInitialCenter()` owner authority and proves one canonical `can-tho` Center;
- add a governed production secret readiness/bootstrap path for current required Core secret names;
- harden the generic Core production release operator so missing current required production secrets blocks traffic promotion before serving state changes;
- preserve exact-SHA, exact-main-CI, merged-PR provenance, non-secret reporting, idempotency, and fail-closed behavior.

## Non-goals

- no feature/product behavior change;
- no new Center business authority or generic seed framework;
- no production migration execution, Worker promotion, route/domain change, application-data mutation, or secret mutation by Engineering;
- no staging runtime deployment or Center heartbeat execution by Engineering;
- no invention, disclosure, or disposal of a production Founder password.

## Dependencies and prerequisites

PLT-ENTRY and PLT-CARE remain authoritative. Core #578 and #579 are bounded release-control implementations under this handoff. Any environment mutation remains owned by Production Train after merged exact-main evidence. Production secret bootstrap requires externally-custodied Founder credentials; staging Center-network enablement additionally requires the canonical initial Center and the governed Center-agent credential source.

## Module and ownership boundary

PLT-RELEASE owns the operator and release-safety boundary. Center remains the sole owner of Center identity through `ensureInitialCenter()`. Access Control remains the owner of Founder and Staff password semantics. Production Train remains the only authority that may execute staging/prod release mutations after merge.

## Persistence and migration

No new schema migration is authorized by this handoff. #578 may create only the canonical initial staging Center through existing Center repository semantics. #579 may create only missing deployment secret material and must not mutate D1 application data.

## Access and trust boundary

Every new operator must bind exact current merged Core main, require successful exact-main CI, require explicit Founder confirmation, inspect secret names only, and fail closed on missing custody or trust material. Founder password material must originate from authorized external custody and must never be generated and discarded without retrievable custody.

## Lifecycle and time

1. merge this governance re-authorization;
2. implement and independently audit #578;
3. merge #578, execute canonical staging Center bootstrap, then establish the governed Center-agent credential source and staging runtime secrets;
4. implement and independently audit #579;
5. merge #579 and prove staging on exact composed candidate;
6. only then may Production Train authorize production secret bootstrap, schema wave, Core promotion, Team promotion, and health verification.

## Mutation safety, idempotency, and concurrency

#578 must be idempotent and converge on exactly one approved `can-tho` Center while failing on semantic conflict. #579 must be create-if-absent, never rotate existing secrets implicitly, preserve serving traffic while materializing prerequisites, and block production promotion if any current required secret remains missing.

## Audit and provenance

Reports may include exact source SHA, issue/PR references, non-secret Center identity, secret names, Worker version IDs, migration names, and PASS/HOLD outcomes. Secret values, passwords, token values, and raw sensitive payloads must never be logged, audited, or placed in issue comments.

## Policy and configuration implications

All affected values are deployment/runtime configuration, not business Policy Center data. Production-required secret inventory must stay aligned with `scripts/verify-runtime-environment-config.mjs`.

## Team Surface Decision

No Team UI work is authorized. Team is only a dependent staging/production consumer that must be validated after Core/provider readiness.

## Errors and observability

Missing exact-main CI, stale main, missing merged-PR provenance, missing custody secret, Center semantic conflict, missing required production secret, serving-version drift, or any production/staging boundary violation must stop the operator and report fail-safe status without exposing secret values.

## Required tests

- #578: owner-authority reuse, idempotent initial Center semantics, exact-main/CI gate, staging-only target, and no production mutation path;
- #579: create-if-absent secret handling, externally-custodied Founder credential requirement, complete production secret inventory, missing-secret release block, serving-version preservation, and no secret output;
- full typecheck, runtime-config verification, feature contracts, migration portability, module boundaries, repository verify, and `git diff --check`.

## Validation commands

Run focused operator tests first, then `npm run types`, `npm run typecheck , `npm run verify:runtime-config`, clean-env `npm run verify:feature-contracts`, `npm run verify:migrations:portable`, `npm run verify:module-boundaries`, clean-env full `npm run verify`, and `git diff --check`.

## Rollout and rollback safety

Engineering stops before staging or production mutation. Merge does not authorize execution. Production Train must re-read exact merged main, PRE_PROD ledger, environment bindings, schema state, and active versions immediately before each environment operation. Runtime promotion must preserve a known rollback version.

## Implementation stop conditions

Stop if PLT-CARE is lost, PLT-ENTRY blocks implementation, Core main drifts materially, a new P0/P1 appears, a secret value could be printed, a raw-SQL duplicate Center authority is introduced, current required secret inventory is incomplete after bootstrap, or any operator can touch production outside explicit Production Train authorization.

## Definition of Done

#578 and #579 are implemented on merged Core main with exact-head CI and independent audit P0=0/P1=0; canonical staging proves initial Center + governed runtime secrets + exact composed Core/Team behavior; production secret readiness is governed and fail-closed; Production Train may then continue explicit production authorization.

## Independent audit

A fresh reviewer must verify exact candidate/base, confirm this handoff is bounded to #578/#579, inspect staging/production trust boundaries, rerun proportional tests, and confirm no staging or production mutation occurred during Engineering before Merge Tower integrates each candidate.
