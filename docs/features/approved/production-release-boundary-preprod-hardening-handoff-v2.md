---
title: Production Release Boundary PRE_PROD Hardening Handoff v2
document_type: IMPLEMENTATION_HANDOFF
feature_id: production-release-boundary
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Bounded PRE_PROD hardening subordinate to the approved Production Release Boundary spec
parent_spec: docs/features/approved/production-release-boundary.md
---

# Production Release Boundary PRE_PROD Hardening Handoff v2

## Purpose

Close the remaining Core PRE_PROD release-governance debt from Core PRs #531, #532, and #543 without authorizing production deployment or data mutation.

## Scope

- make permission-registry metadata transition concurrency-safe and emit transition audit only for the winning mutation;
- freeze the Guardian lifecycle regression test to its intended active interval;
- require the production 0060-0077 migration operator to validate the exact canonical ledger prefix, rejecting unknown, duplicate, or partial in-range states;
- run read-only postflight integrity checks before `ALREADY_COMPLETE` can report PASS;
- replace unrecoverable random staging Founder bootstrap passwords with a governed externally-custodied password source;
- provide a staging-only one-shot Founder password recovery path with canonical identity, audit, session revocation, Team login proof, and recovery-binding cleanup.

## Non-goals

- no production Worker deployment, traffic promotion, D1 migration, application-data mutation, or production secret mutation;
- no production Founder credential reset;
- no Team UI change;
- no new product-domain authority;
- no migration-number allocation in this packet.

## Dependencies and prerequisites

Migrated implementation authority comes from the current Jira Job plus applicable Directives; exact Git/CI/review/runtime facts remain fail-closed evidence. Recovery execution requires an exact current merged Core `main` SHA with green main CI plus explicit Founder/operator confirmation. `STAGING_FOUNDER_RECOVERY_PASSWORD` must already exist in authorized external custody; Core must never invent or disclose its value.

## Module and ownership boundary

Current Jira release Job + PAP-185/applicable Directives own release/operator authority. This handoff contributes only bounded release-safety tooling. Access Control continues to own local-password credential semantics. The recovery adapter is bounded to the canonical staging Founder and does not create a second authentication authority.

## Canonical model and contracts

Production migration state is valid only when the complete migration ledger equals the canonical baseline 0001..0059 or the canonical baseline plus exact 0060..0077 wave. Founder recovery identity comes from `access_bootstrap_state('founder-v1')`; recovery references are non-secret bounded identifiers and passwords are never audit payload data.

## Persistence and migration

No schema migration is required. Existing append-only `audit_events`, `access_bootstrap_state`, `access_staff_password_credentials`, and `access_staff_sessions` are reused.

## Access and trust boundary

Recovery is staging-only. Both `PINO_FOUNDER_RECOVERY_PASSWORD` and `PINO_FOUNDER_RECOVERY_REF` must be present together, the login identifier must equal the canonical Founder email, and the supplied login password must equal the governed recovery password. Production context fails closed if recovery configuration is present.

## Lifecycle and time

1. validate exact current merged Core main plus green CI;
2. resolve canonical staging Founder identity;
3. verify authorized recovery-password custody and staging perimeter;
4. materialize a temporary recovery-bearing Core version;
5. promote that exact staging version only;
6. prove Founder login/session through Team staging and exactly one recovery audit for the ref;
7. remove recovery bindings from active staging serving state;
8. preserve the recovered credential for authorized operators.

## Mutation safety, idempotency, and concurrency

Permission-registry mutation re-reads canonical metadata after a concurrent winner. Founder recovery uses credential version/hash guarding inside one D1 batch, revokes pre-existing sessions, and treats a consumed recovery reference as non-mutating. The staging operator captures the prior serving version and restores it on failure after traffic changes.

## Audit and provenance

Permission transition audit exists only for the successful transition. Founder recovery appends exactly one `ACCESS_FOUNDER_PASSWORD_RECOVERED` event per successful reference with the non-secret recovery ref and authentication method; password values must never be logged, printed, or persisted in audit payloads.

## Policy and configuration implications

Recovery secrets and Cloudflare Worker versions are `DEPLOYMENT_CONFIG`. They are not Founder Policy Center business policy.

## Team Surface Decision

Team is used only as the staging proof surface through the existing `/api/staff-auth/login` and `/api/staff-auth/status` contract. No Team navigation or authorization model changes are in scope.

## Errors and observability

Unknown/duplicate/partial migration ledgers fail closed. `ALREADY_COMPLETE` cannot bypass postflight. Missing/partial Founder recovery configuration, non-staging use, invalid ref, wrong Founder identity/password, missing custody secret, stale Core SHA, red CI, or staging perimeter drift all stop the operator.

## Required tests

- permission-registry concurrency/reconciliation focused tests;
- Guardian lifecycle deterministic-time regression test;
- production migration-wave node tests covering exact baseline/completed ledgers plus unknown, duplicate, and partial failures;
- Founder local-password recovery tests proving production deny, staging reset, old-session revocation, old-password rejection, new-password login, consumed-ref idempotence, and no credential leakage;
- static staging operator tests proving exact-main/CI gate, no random discarded bootstrap password, staging-only recovery, Team proof, cleanup, rollback, and no production environment mutation;
- lint, typecheck, feature contracts, module boundaries, runtime config, migration portability/greenfield, and diff checks proportional to the packet.

## Validation commands

Run focused tests first, then `npm run typecheck`, `npm run lint`, `env -u PINO_PROJECT_CODE npm run verify:feature-contracts`, `npm run verify:module-boundaries`, `npm run verify:runtime-config`, `npm run verify:migrations:portable`, `npm run verify:greenfield-rebase`, and `git diff --check`.

## Rollout and rollback safety

Engineering stops before executing staging recovery. The workflow itself can mutate staging only after explicit issue authorization and restores the previous staging serving version if a later step fails. Production is never a target of this operator.

## Implementation stop conditions

Stop if current main drifts materially, live ownership facts show duplicate source ownership, production environment appears in the recovery operator, a recovery password could be printed/audited, migration ledger validation is not exact, or focused/static tests fail.

## Definition of Done

All five live PLT-RELEASE records from #531/#532/#543 are code-fixed or operationally closed by this bounded packet; exact candidate tests and governance gates pass; the branch is pushed and PR-ready; no staging recovery, merge, or production operation has been executed by Engineering.

## Independent audit

A fresh reviewer must verify exact candidate SHA/base, inspect the five debt closures and staging-only recovery trust boundary, rerun proportional tests, and confirm no production mutation path was introduced before Merge Tower may integrate the PR.
