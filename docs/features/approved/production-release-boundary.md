---
title: Production Release Boundary
document_type: FEATURE_SPEC
feature_code: PLT-RELEASE
feature_id: production-release-boundary
feature_kind: GOVERNANCE
domain: PLATFORM
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved 2026-08-31 governed production-release boundary
surfaces: pino-core, pino-web, pino-team-os
---

# Production Release Boundary

## Intent

Make `main` the reviewed canonical source line without making a merge an implicit production release.
Production traffic changes require a separate exact-artifact release action with explicit Founder authorization.

## Canonical release rule

For every production-serving PINO repository:

1. merge/CI may create or validate immutable artifacts or Worker versions;
2. a push to `main` must not by itself promote new code to production traffic;
3. production promotion identifies one exact reviewed SHA/version;
4. release authorization is explicit and release-specific;
5. production configuration, migrations, data writes, and traffic promotion remain separate authorities;
6. post-release verification and rollback evidence are mandatory for a completed release.

## Release risk classes

The legacy release-risk tool and Class A/B/C classifier are retired under PAP-612. `docs/release-risk-policy.json` is a retirement tombstone, not an active safety policy. The live Jira Release Job, PAP-185, and applicable Directives specify staging and release evidence. Missing authority blocks Production and must be resolved through the live governance path; a repository-local classifier does not infer obligations.

The legacy Class A/B/C labels below are historical only; current staging requirements must be read from the live Jira Release Job and applicable Directives.



Staging is a release capability, not a second production system. It should use minimal recreateable fixtures and must not become a durable business-data authority. A feature may move toward `PROD_READY` only when the live Jira Release Job, PAP-185, and applicable Directives explicitly define and satisfy its release obligations. No Class A/B/C metadata shortcut exists.

## pino-web boundary v1

`pino-web` currently uses Cloudflare Workers Builds with `main` as the production branch. The safe v1 boundary keeps Git integration but changes its production deploy command from traffic-changing `wrangler deploy` to non-promoting `wrangler versions upload`.

After that configuration change:

- pushes to `main` may still build and upload an immutable Worker version;
- the active production deployment must remain unchanged;
- GitHub CI must stop treating `main` SHA equality with production as a normal CI invariant;
- a separate governed promotion path must select and promote the exact intended version only after explicit Founder release authorization.

Disconnecting Git integration entirely is permitted later, but is not required for v1 if the deploy command is non-promoting.

## Release identity

Release evidence must bind repository, exact 40-character source SHA, immutable Worker version when applicable, environment, authorization event, pre-release active version, promoted version, and verification result.

A branch name, PR number, latest build, successful CI run, or registry readiness state is never sufficient release identity.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Current Jira release Job + PAP-185/applicable Directives own delivery/release authority and strategy. This specification preserves factual release-safety tools only; no tool or PLT-RELEASE feature state grants Production authority. Product domains continue to own product semantics. Exact source SHA plus immutable runtime version identify the release artifact.

### F2. Access Control, Actor Context, and Trust Zone

Production promotion is privileged infrastructure mutation. Repository merge permission, CI success, feature ownership, or care ownership do not grant production release authority.

### F3. Lifecycle and Time

A release moves through reviewed source -> immutable candidate -> explicitly authorized promotion -> verification. If `main` advances, an approval for an older implicit/latest state cannot silently float forward.

### F4. Mutation Safety, Idempotency, and Concurrency

Candidate creation must not alter production traffic. Promotion must target one exact candidate and capture the previous deployment for rollback. Concurrent or stale release requests fail closed.

### F5. Audit and Change Provenance

Git SHA, PR provenance, CI evidence, Cloudflare version/deployment identifiers, authorization, and verification must remain attributable.

### F6. Policy, Configuration, and Decision Ownership

Branch triggers, deploy commands, Worker routes, account bindings, tokens, and environment selection are `DEPLOYMENT_CONFIG`, not Founder Policy Center business policy.

### F7. Errors, Observability, and Operational Failure

Missing candidate identity, stale main assumptions, failed validation, missing release credentials, unexpected active version, failed promotion, or failed smoke verification must stop the release and preserve/restore the prior deployment where possible.

## Non-goals

- No automatic production release merely because CI is green.
- No D1 migration or production data write authority.
- No change to product behavior.
- No requirement to disconnect Cloudflare Git integration if it can be made non-promoting.
- No hidden bypass through ad-hoc local `wrangler deploy` as the normal release path.

## Acceptance criteria

- `PLT-RELEASE` remains a registered compatibility/history identity for the release-safety packet; current Production authority comes from the current Jira release Job + PAP-185/applicable Directives.
- Core production release governance remains exact-SHA and explicit-approval based.
- `pino-web` Workers Builds production trigger cannot promote traffic from a normal `main` push.
- Web CI distinguishes candidate-build validation from production-release verification.
- A governed exact-candidate Web production promotion path is documented/implemented before Web is treated as release-complete.
- Existing Web production remains untouched while the boundary is prepared.
- Jira Job + applicable Directives define engineering/reconcile authority; factual exact-SHA/current-main/CI/review checks remain fail-closed and do not absorb release semantics.
- Release planning resolves Class A/B/C from the canonical policy; unclassified release work fails closed to Class C.
- Staging is required by risk policy, not by a universal lifecycle sequence.
