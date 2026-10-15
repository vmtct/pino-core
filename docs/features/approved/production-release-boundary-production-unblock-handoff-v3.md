---
title: Production Release Boundary Production Unblock Handoff v3
document_type: IMPLEMENTATION_HANDOFF
feature_id: production-release-boundary
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved bounded production-unblock implementation for Core #578 and #579; immutable approval record required at docs/governance/approvals/plt-release-production-unblock-founder-approval-2026-09-06.md
parent_spec: docs/features/approved/production-release-boundary.md
---

# Production Release Boundary Production Unblock Handoff v3

## Purpose

Re-open PLT-RELEASE implementation only for the two release-critical gaps discovered by Production Train after PRE_PROD code debt was cleared: governed staging initial Center bootstrap (#578) and governed current production secret bootstrap/release gating (#579).

## Scope

- add a staging-only exact-current-main operator that invokes the existing `ensureInitialCenter()` owner authority and proves one canonical `can-tho` Center;
- add a governed production secret readiness/bootstrap path for current required Core secret names;
- harden the generic Core production release operator so missing current required production secrets **or missing/non-PASS exact-operation bootstrap provenance** blocks traffic promotion before serving state changes;
- preserve exact-SHA, exact-main-CI, merged-PR provenance, non-secret reporting, idempotency, and fail-closed behavior.

## Non-goals

- no feature/product behavior change;
- no new Center business authority or generic seed framework;
- no production migration execution, Worker promotion, route/domain change, application-data mutation, or secret mutation by Engineering;
- no staging runtime deployment or Center heartbeat execution by Engineering;
- no invention, disclosure, or disposal of a production Founder password.

## Dependencies and prerequisites

This handoff is valid only when the authority-side `main` already contains `docs/governance/approvals/plt-release-production-unblock-founder-approval-2026-09-06.md`, the immutable canonicalization of Founder approval from Core #580. A candidate that introduces or edits that approval record in the same change that opens implementation authority is self-authorizing and must HOLD. Migrated implementation authority comes from the current Jira Job plus applicable Directives; exact Git/CI/review/runtime facts remain fail-closed evidence. Core #578 and #579 are bounded release-control implementations under this handoff. Any environment mutation remains owned by Production Train after merged exact-main evidence. Production secret bootstrap requires externally retrievable custody for every durable credential/cryptographic secret it may materialize, including Founder credentials, `STAFF_PASSWORD_PEPPER`, `STAFF_REGISTRATION_PII_KEY`, and `PRACTICE_PUBLICATION_HMAC_KEY_V1`; staging Center-network enablement additionally requires the canonical initial Center and the governed Center-agent credential source.

## Module and ownership boundary

Current Jira release Job + PAP-185/applicable Directives own the operator/release authority boundary. This handoff preserves only release-safety tools and facts. Center remains the sole owner of Center identity through `ensureInitialCenter()`. Access Control remains the owner of Founder and Staff password semantics. Production Train remains the executing authority for staging/prod release mutations only when the current Jira/PAP-185 authority is present.

## Persistence and migration

No new schema migration is authorized by this handoff. #578 may create only the canonical initial staging Center through existing Center repository semantics. #579 may materialize only missing deployment secret bindings from pre-existing externally-custodied source material and must not generate durable production secret material or mutate D1 application data.

## Access and trust boundary

Every new operator must bind exact current merged Core main, require successful exact-main CI, require explicit Founder confirmation, inspect secret names only, and fail closed on missing custody or trust material. Durable production credentials and cryptographic material must originate from authorized, retrievable external custody and must never be generated only inside GitHub Actions or Cloudflare and then discarded without recovery custody.

#578 staging Center mutation is authorized only by one newly opened issue in repository `vmtct/pino-core` created by Founder login `vmtct` with the exact title `[GPT] Staging initial Center bootstrap`. Its body must contain exactly one `CORE_SHA: <40-hex>` line equal to current merged `main` and the exact confirmation token `CONFIRM: BOOTSTRAP_STAGING_INITIAL_CENTER`. The workflow must independently re-resolve repository identity, initiating actor, current `main`, merged-PR provenance, and successful exact-main CI before any D1 mutation. Wrong repository, actor, title, missing/duplicate/stale SHA, wrong token, or reuse of implementation approval as execution approval is REJECTED without staging mutation.

#579 production-secret mutation is authorized only by one newly opened issue in repository `vmtct/pino-core` created by Founder login `vmtct` with the exact title `[GPT] Production runtime secret bootstrap`. Its body must contain exactly one `CORE_SHA: <40-hex>` line equal to current merged `main` and the exact confirmation token `CONFIRM: SET_PRODUCTION_RUNTIME_SECRETS`. The workflow must independently re-resolve repository identity, initiating actor, current `main`, merged-PR provenance, and successful exact-main CI immediately before entering the serialized mutation boundary. Wrong repository, actor, title, missing/duplicate/stale SHA, wrong token, edited/reused unrelated issue semantics, or any mismatch is REJECTED before Cloudflare mutation. Merge permission, CI success, prior staging approval, #579 implementation approval, or a production-release issue do not substitute for this separate production-configuration authorization event.

#579 must also harden the canonical `[GPT] Core production release` authorization contract in `docs/production-release-governance.md` and `.github/workflows/core-production-release.yml`. In addition to the existing exact `CORE_SHA` and `CONFIRM: RELEASE_PRODUCTION`, the release issue body must contain exactly one `PRODUCTION_SECRET_BOOTSTRAP_ISSUE: <positive integer>` line. The release operator must fetch that exact issue from `vmtct/pino-core` and re-prove that it is a Founder-authored `[GPT] Production runtime secret bootstrap` authorization for the same current `CORE_SHA`, with the required confirmation token and valid custody evidence. It must then recompute the canonical non-secret operation hash as lowercase hex SHA-256 over the exact UTF-8 string `v1\n<CORE_SHA>\n<bootstrap-issue-number>\npino-core\nproduction` (no trailing newline) and resolve only `pino/psb/v1/<operation-hash>/t`. This v1 serialization, Worker `pino-core`, and environment `production` are fixed inputs; neither workflow may substitute aliases or alternate encodings. The referenced issue number is therefore the unique release-to-bootstrap discriminator: if multiple bootstrap issues exist for the same SHA/Worker/environment, only the explicitly referenced issue can authorize that release. Missing, duplicated, malformed, cross-SHA, cross-repository, edited, closed-without-PASS, or otherwise invalid bootstrap references fail closed before traffic mutation.

## Lifecycle and time

1. merge this governance re-authorization;
2. implement and independently audit #578;
3. merge #578, execute canonical staging Center bootstrap, then establish the governed Center-agent credential source and staging runtime secrets;
4. implement and independently audit #579;
5. merge #579 and prove staging on exact composed candidate;
6. only then may Production Train authorize production secret bootstrap, schema wave, Core promotion, Team promotion, and health verification.

## Mutation safety, idempotency, and concurrency

#578 uses the existing Center owner semantics and a D1-protected write boundary. The absent -> created transition must commit the canonical `can-tho` Center, one command receipt keyed by the exact Core SHA plus Founder issue number, and the winning bootstrap audit event in one atomic D1 batch. A retry with the same receipt replays the canonical result; reuse of the receipt with a different fingerprint fails closed. Concurrent executions may produce only one winning transition and one audit event; losers must re-read and accept only the exact approved Center meaning. If `can-tho` already exists with the approved meaning, the operator is a non-mutating idempotent PASS and must not emit a second creation audit. Any conflicting meaning is HOLD.

#579 has a fixed GitHub Actions concurrency group with `cancel-in-progress: false`; only one canonical production-secret bootstrap run may enter the Cloudflare mutation region at a time. The Founder issue number plus exact current Core SHA is the operation receipt. Before that region, Production Train must have mirrored each required durable secret from an authorized retrievable external secret store into a dedicated GitHub Actions **source** secret and supplied a non-secret opaque custody reference for each source in the authorization evidence. For a missing target binding `X`, the canonical transport mirror is `PINO_PRODUCTION_SOURCE_X` and the Founder issue must contain exactly one `CUSTODY_REF_X: <opaque-non-secret-reference>` line; the operator may create `X` only when both are present. This applies to any missing durable required binding, including `PARENT_PIN_PEPPER`, `STAFF_PIN_PEPPER`, `STAFF_PASSWORD_PEPPER`, `PINO_BOOTSTRAP_FOUNDER_PASSWORD`, `STAFF_REGISTRATION_PII_KEY`, and `PRACTICE_PUBLICATION_HMAC_KEY_V1`; the Founder email configuration must likewise come from its explicit source mirror rather than be invented. Source mirrors are transport, not custody authority. The workflow must fail closed if any required source mirror or custody reference is absent and must never call `openssl rand`, UUID/random generators, or equivalent to invent durable production secret material. Inside the serialized region the workflow must re-prove exact-main/CI/merged-PR provenance, capture the active serving version, and re-read secret binding names immediately before each possible write. A binding that is present is immutable to this operator and is never overwritten. A missing binding may be created once from its corresponding externally-custodied source mirror only; immediately after each write the workflow must capture the resulting non-secret Worker version identity and re-read binding names before proceeding. Unexpected serving/version drift, receipt mismatch, or any out-of-band concurrent mutation is HOLD and stops further writes. Retries after a partial run operate only on names still absent and never rotate names already present.

## Audit and provenance

#578 defines stable audit action `PLT_STAGING_INITIAL_CENTER_BOOTSTRAPPED` with subject type `center` and the canonical Center id. The D1 audit event is atomic with the winning Center creation and records system actor plus Founder authorization provenance, exact Core SHA, issue number, workflow run id, environment, before state `ABSENT`, and the non-secret resulting Center key/display name/timezone/status. Idempotent no-op retries do not duplicate the creation event.

#579 defines stable release-provenance action `PLT_PRODUCTION_SECRET_BOOTSTRAPPED`. Because Cloudflare secret state and GitHub provenance cannot share one transaction, provenance is split into **non-authorizing step receipts** and one **terminal operation receipt**. The sole canonical writer is `.github/workflows/production-runtime-secret-bootstrap.yml`; it is the only repository workflow allowed `statuses: write`, while the production-release workflow may read statuses but must not write them. Repository verification must fail if another workflow gains `statuses: write`. After each successful mutation/postflight, the bootstrap workflow appends a GitHub commit status on the exact source SHA under `pino/psb/v1/<operation-hash>/s/<NN>` where `<NN>` is the fixed two-digit ordinal (`01` through `99`) of the governed step in the #579 operator plan, with `target_url` exactly `https://github.com/vmtct/pino-core/actions/runs/<GITHUB_RUN_ID>`; step contexts can prove progress but can never authorize promotion. The canonical terminal context is `pino/psb/v1/<operation-hash>/t`. The status namespace is intentionally compact: terminal context length is exactly 78 ASCII characters and every step context is exactly 81 ASCII characters, both below GitHub Commit Status API `context` maximum 100 characters. Repository verification must assert every emitted canonical context is ASCII and `context.length <= 100`. `<NN>` ordinal-to-step semantic mapping must be append-only in the Founder issue evidence and a retry must reuse the same ordinal for the same governed step. `<operation-hash>` is the lowercase hex SHA-256 of the exact UTF-8 v1 serialization `v1\n<CORE_SHA>\n<Founder-issue-number>\npino-core\nproduction` with no trailing newline. The operator may append terminal `PASS` only after every required secret name is present, all expected resulting non-secret Worker version identities are re-proven, no serving/version drift exists, all required step provenance has persisted, and the top-level Founder issue evidence record has persisted. Any failed mutation, failed provenance write, incomplete postflight, drift, or recovery-required state must append terminal `HOLD` when transport permits and end without promotion authority.

The generic Core production release operator must use the release request's exact `PRODUCTION_SECRET_BOOTSTRAP_ISSUE` reference, independently revalidate that bootstrap authorization, recompute its canonical operation hash, and inspect the **newest status entry for that exact terminal context without skipping untrusted newer entries**. A release-authorizing terminal PASS requires all of: state `success`; `creator.login == "github-actions[bot]"` and creator type `Bot`; target URL exactly a `vmtct/pino-core` Actions run URL; the referenced run fetched independently from the Actions API has repository `vmtct/pino-core`, event `issues`, head SHA equal to exact `CORE_SHA`, status `completed`, conclusion `success`, actor and triggering actor `vmtct`, and `workflow_id` equal to the live active workflow id resolved for exact path `.github/workflows/production-runtime-secret-bootstrap.yml`; and the Founder bootstrap issue contains the matching append-only PASS evidence for the same issue number, run id, operation hash, Core SHA, Worker `pino-core`, and environment `production`. Any newest same-context status from another creator, another workflow/run, wrong repository/SHA/event/actor, malformed or mismatched target URL, or a newer HOLD/error invalidates release authority even if an older trusted PASS exists. Step-level SUCCESS, an older terminal PASS followed by HOLD or forged/untrusted status, missing terminal status, stale/mismatched operation identity, or all names present without a trusted terminal PASS all block promotion. A recovery run must re-prove the complete current state and may append a newer terminal PASS only after recovery provenance is complete; prior HOLD and step receipts remain append-only evidence and are never erased. The corresponding Founder issue records actor login `vmtct`, issue number, exact Core SHA, target environment/Worker, workflow run id, timestamp, before-missing names, after-present names, resulting non-secret Worker version ids, operation hash, and terminal PASS/HOLD outcome. This compensating boundary is mandatory because cross-system atomic audit is unavailable.

Reports and audit records may include exact source SHA, issue/PR references, non-secret Center identity, secret **names**, Worker version IDs, migration names, timestamps, and PASS/HOLD outcomes. Secret values, passwords, token values, hashes derived from secret values, and raw sensitive payloads must never be logged, audited, placed in commit-status descriptions, or written to issue comments.

## Policy and configuration implications

All affected values are deployment/runtime configuration, not business Policy Center data. Production-required secret inventory must stay aligned with `scripts/verify-runtime-environment-config.mjs`.

## Team Surface Decision

No Team UI work is authorized. Team is only a dependent staging/production consumer that must be validated after Core/provider readiness.

## Errors and observability

Missing exact-main CI, stale main, missing merged-PR provenance, invalid #578/#579 execution authorization, missing custody reference/source mirror, attempted durable production secret generation, Center semantic conflict, command-receipt reuse with a different fingerprint, concurrent/out-of-band Worker-version drift, provenance-persistence failure, untrusted or wrong-workflow terminal status, missing/non-PASS exact-operation bootstrap provenance, missing required production secret, serving-version drift, or any production/staging boundary violation must stop the operator and report fail-safe status without exposing secret values.

## Required tests

- #578: exact `vmtct/pino-core` repository + `vmtct` actor + `[GPT] Staging initial Center bootstrap` title + single current `CORE_SHA` + `CONFIRM: BOOTSTRAP_STAGING_INITIAL_CENTER` authorization, negative wrong-repo/actor/title/token/duplicate-or-stale-SHA cases, owner-authority reuse, atomic Center + command-receipt + audit winner, same-receipt replay, mismatched-receipt deny, concurrent winner/loser convergence, idempotent existing-Center no-op, staging-only target, and no production mutation path;
- #579: exact `vmtct/pino-core` repository + `vmtct` actor + `[GPT] Production runtime secret bootstrap` title + single current `CORE_SHA` + `CONFIRM: SET_PRODUCTION_RUNTIME_SECRETS` authorization, negative wrong-repo/actor/title/token/duplicate-or-stale-SHA cases, fixed workflow concurrency serialization, same-operation retry, different-operation serialization, immediate pre-write re-read, create-if-absent secret handling, partial-run recovery, out-of-band version-drift HOLD, externally retrievable custody + dedicated source-mirror requirement for Founder credentials and every durable production crypto secret, canonical `PINO_PRODUCTION_SOURCE_X` + `CUSTODY_REF_X` mapping, missing/duplicate custody-ref or source-mirror denial, no durable production secret generation, complete production secret inventory, append-only non-authorizing step receipts + latest-terminal-context PASS/HOLD provenance, compact `pino/psb/v1/<hash>` status contexts with full 64-hex hash and explicit <=100-character verifier plus overlength rejection test, fixed two-digit step ordinal mapping, provenance-write failure HOLD/recovery, exact-operation terminal-PASS promotion gate, release-request binding to one exact `PRODUCTION_SECRET_BOOTSTRAP_ISSUE`, multi-bootstrap same-SHA disambiguation, sole-workflow `statuses: write` enforcement, trusted `github-actions[bot]` creator plus exact active bootstrap-workflow/run provenance, newest-same-context fail-closed selection, negative missing/duplicate/malformed/cross-SHA bootstrap-reference cases, forged same-context creator/status, wrong workflow/run/repository/SHA/event/actor/target-URL cases, negative step-SUCCESS-only + all-names-present + absent/HOLD/older-PASS-then-HOLD/stale/mismatched-terminal-provenance release cases, missing-secret release block, serving-version preservation, and no secret output;
- full typecheck, runtime-config verification, feature contracts, migration portability, module boundaries, repository verify, and `git diff --check`.

## Validation commands

Run focused operator tests first, then `npm run types`, `npm run typecheck`, `npm run verify:runtime-config`, clean-env `npm run verify:feature-contracts`, `npm run verify:migrations:portable`, `npm run verify:module-boundaries`, clean-env full `npm run verify`, and `git diff --check`.

## Release risk classification

**Class C / HIGH** safety profile under PAP-185. This bounded production-unblock slice carries the canonical `DATABASE_OR_DATA_MIGRATION`, `AUTHN_OR_AUTHZ`, `CROSS_RUNTIME`, and `EXTERNAL_INTEGRATION` signals: it authorizes a governed staging D1 Center bootstrap path, production credential/cryptographic-secret readiness, Cloudflare Worker secret configuration, and exact composed Core/Team release verification. The required staging mode is `FULL_E2E`.

Before any production promotion, Production Train must collect the Class C evidence set from `docs/release-risk-policy.json`: `EXACT_ARTIFACT`, `CI_PASS`, `SPEC_CODE_TEST_REVIEW`, `FULL_STAGING_E2E`, `PRODUCTION_PREFLIGHT`, `CONTROLLED_PROMOTION`, `PRODUCTION_ROLLBACK_READY`, and `PRODUCTION_SMOKE`. Merge or operator availability does not satisfy these gates. #578 must prove the exact merged Core candidate can materialize the canonical staging Center and preserve its audit/idempotency invariants; #579 must prove required runtime-secret readiness and the Core/Team composed staging journeys without exposing or rotating secret material. Missing any Class C evidence keeps production on HOLD.

## Rollout and rollback safety

Engineering stops before staging or production mutation. Merge does not authorize execution. Production Train must re-read exact merged main, PRE_PROD ledger, environment bindings, schema state, and active versions immediately before each environment operation. Runtime promotion must preserve a known rollback version.

## Implementation stop conditions

Stop if live ownership facts show duplicate source ownership, Core main drifts materially, a new P0/P1 appears, a secret value could be printed, a raw-SQL duplicate Center authority is introduced, current required secret inventory is incomplete after bootstrap, or any operator can touch production outside explicit Production Train authorization.

## Definition of Done

#578 and #579 are implemented on merged Core main with exact-head CI and independent audit P0=0/P1=0; canonical staging proves initial Center + governed runtime secrets + exact composed Core/Team behavior; production secret readiness is governed and fail-closed; Production Train may then continue explicit production authorization.

## Independent audit

A fresh reviewer must verify exact candidate/base, confirm this handoff is bounded to #578/#579, inspect staging/production trust boundaries, rerun proportional tests, and confirm no staging or production mutation occurred during Engineering before Merge Tower integrates each candidate.
