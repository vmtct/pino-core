---
title: PLT-RELEASE PRE_GA_RESETTABLE Founder Decision Record
document_type: FOUNDER_APPROVAL_EVIDENCE
spec_status: APPROVED
canonical_repo: pino-core
date: 2026-09-07
authority: Founder lifecycle and release decision evidence for a governed PRE_GA_RESETTABLE reset/rebuild; no environment mutation authority
feature_code: PLT-RELEASE
source_issue: vmtct/pino-core#600
source_author: vmtct
source_created_at: 2026-09-07T09:12:12Z
---

# PLT-RELEASE PRE_GA_RESETTABLE Founder Decision Record

## Decision

Founder decision recorded in Core issue #600 declares production **PRE_GA_RESETTABLE** until a later explicit Founder declaration makes production data durable.

Current production data is disposable/mock. Release readiness therefore targets the current canonical model rather than preserving legacy pre-GA Staff or external-identity compatibility solely for disposable state.

The decision authorizes a later canonical implementation handoff to define the bounded governed reset/rebuild mechanism required for this release. This evidence record does not itself mark PLT-RELEASE implementation-ready, merge implementation, execute staging or production mutation, deploy runtime, or weaken independent audit/PRE_PROD gates.

## Governed reset outcome

A later implementation handoff may authorize only the mechanisms needed to enforce the Founder-approved sequence:

1. freeze exact merged release SHA/composition and successful exact-main CI;
2. capture a read-only production D1 snapshot/rollback reference;
3. reset/recreate production D1 through a governed operator, never ad-hoc schema mutation;
4. apply the canonical migration chain from an empty database through current latest;
5. bootstrap the canonical Center and Founder;
6. establish required production secrets through the governed #591/equivalent secret path without exposing values;
7. seed only approved mock Staff required for verification using the current local-auth model, never restore legacy external identities;
8. deploy providers/authorities before consumers: Core → Team → Web;
9. verify authentication and critical workflows on the reset baseline;
10. record exact schema/runtime versions and declare the verified reset state the new production baseline.

## Safety and lifecycle constraints

- Production must be snapshotted before reset.
- Reset execution requires exact target environment, exact merged SHA, and explicit Founder-confirmed operator execution.
- Fresh staging evidence and applicable PRE_PROD P0/P1 policy remain mandatory.
- The decision supersedes legacy-preservation requirements only for current disposable pre-GA state.
- It does not authorize improvised `wrangler d1` reset, direct deployment, secret disclosure, or bypass of canonical release mechanisms.
- `LIVE_DURABLE` begins only after a later explicit Founder declaration.

## Source authority

The external Founder decision was created by GitHub login `vmtct` in `vmtct/pino-core` issue #600 on `2026-09-07T09:12:12Z` with title:

`P0 PINO Production: govern PRE_GA_RESETTABLE production reset release`

At canonicalization time the issue is OPEN and explicitly states both `Production is explicitly **PRE_GA_RESETTABLE**` and `Current production data is disposable/mock.`

Immutable source capture for issue identity, exact body, author, timestamps, edit/rename history, and SHA-256 integrity is recorded at `docs/governance/evidence/plt-release-founder-decision-600-source.json`.

## Canonicalization effect

Once this evidence record is merged into `main`, a later separate governance candidate may cite it as immutable repository authority for a PRE_GA reset/rebuild implementation handoff.

This approval record itself does not change feature readiness, the active handoff, feature-governance epoch, staging state, production state, or release eligibility.
