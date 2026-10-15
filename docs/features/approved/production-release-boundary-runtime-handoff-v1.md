---
title: Production Release Boundary Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: production-release-boundary
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Production Release Boundary spec
parent_spec: docs/features/approved/production-release-boundary.md
---

# Production Release Boundary Runtime Handoff v1

## Purpose

Implement the first governed decoupling of source integration from production traffic promotion, beginning with `pino-web`.

## Scope

- register PLT-RELEASE in Core governance;
- change Cloudflare Workers Builds production behavior for `pino-web` from `wrangler deploy` to `wrangler versions upload` or equivalently disable automatic production promotion;
- update Web CI so a normal push to `main` validates the candidate build without asserting that production now runs that SHA;
- add/document an explicit exact-candidate production promotion path;
- preserve existing production routes, bindings, vars, secrets, and active deployment during decoupling.

## Non-goals

- no product/runtime behavior change;
- no D1 or application-data mutation;
- no production promotion as part of this implementation slice;
- no broad Cloudflare account redesign;
- no forced conversion of every repository in the same PR.

## Dependencies and prerequisites

Current Jira Job + applicable Directives govern migrated implementation authority. Live branch/worktree/PR/process facts must show no duplicate source ownership. Current Web production deployment identity must be observed before and after configuration mutation.

## Module and ownership boundary

Core owns the canonical governance contract. `pino-web` owns its CI/release workflow projection. Cloudflare Workers Builds branch/deploy configuration is a Production side-effect surface governed by the current Jira release Job + PAP-185/applicable Directives; it is not application runtime semantics and this handoff does not grant release authority.

## Canonical model and contracts

Candidate identity = repository + exact source SHA + immutable Worker version. Production identity = active Cloudflare deployment/version. Promotion must name the candidate explicitly.

## Persistence and migration

NOT_APPLICABLE. No application persistence or D1 migration is authorized.

## Access and trust boundary

Cloudflare configuration and production promotion require production-capable credentials. Missing required API permission or secret fails closed; do not substitute an unrelated credential or copy personal OAuth material into repository history.

## Lifecycle and time

1. observe current production identity;
2. make the build trigger non-promoting;
3. prove a normal source event cannot change active production traffic;
4. merge repository-side release governance only after step 2 is proven;
5. promote a candidate only under a later explicit release authorization;
6. verify and record resulting production identity.

## Mutation safety, idempotency, and concurrency

The boundary mutation must preserve the currently active deployment. Re-reading trigger configuration after mutation is required. Any unexpected traffic/version change is a stop condition.

## Audit and provenance

Record trigger configuration before/after, exact Git SHA, candidate version, release request, active version before/after, and verification evidence.

## Policy and configuration implications

All settings in this slice are `DEPLOYMENT_CONFIG`. None belong in Founder Policy Center.

## Team Surface Decision

NOT_APPLICABLE. This slice changes delivery infrastructure, not TOS/BO navigation or authorization.

## Errors and observability

Authentication/permission failure for the Workers Builds API blocks the Cloudflare mutation. CI must report candidate-build failures separately from release failures.

## Required tests

- Core feature-contract verification for PLT-RELEASE registration;
- Web unit/contract test that normal CI does not assume `main == production`;
- Web build/typecheck;
- exact Cloudflare trigger readback proving production deploy command is non-promoting before Web merge;
- production build-info/deployment identity unchanged immediately after boundary mutation.

## Validation commands

Core: `npm run verify:feature-contracts` and `git diff --check`.
Web: re-attest exact current Core main, candidate/base/merge-base, branch/worktree cleanliness and live ownership facts; then run focused contract tests, typecheck/build, and `git diff --check`.

## Rollout and rollback safety

First mutate only the build trigger so future `main` pushes cannot promote. Do not promote a candidate in this slice. If the trigger mutation is wrong, restore the prior trigger configuration; existing active production deployment must remain intact.

## Implementation stop conditions

Stop before Web merge if Cloudflare production trigger is still traffic-promoting, current production identity cannot be observed, duplicate source ownership exists, drift requires reconciliation, or production-release credentials/authority are missing.

## Definition of Done

The Production boundary is canonical: current Jira release Job + PAP-185/applicable Directives own release authority; Web automatic promotion from `main` is disabled/non-promoting and proven by readback; repository CI/release semantics reflect the new boundary; no production traffic change occurred during decoupling; no unresolved P0/P1 governance drift remains.

## Independent audit

A fresh reviewer must compare the approved release-safety specification, Cloudflare trigger evidence, Web workflows, and tests before any Web `main` merge that relies on the new boundary.
