# Delivery State Shadow v1

Status: SHADOW / READ-ONLY
Owner: Production / Release Center
Date: 2026-09-17

## Purpose

`DELIVERY_STATE` is a single read-only projection for delivery evidence that previously accumulated across merge/release governance wrappers.
It exists to remove repeated narrative reconstruction without creating a new governance authority.

During this shadow phase:

- Production / Release Center remains the only authority that may declare canonical `MERGE_READY` or `RELEASE_READY`;
- the evaluator emits only `*_CANDIDATE` states;
- the evaluator performs no Git, GitHub, Cloudflare, D1, browser, or production mutation;
- existing merge and release paths remain active until an explicit cutover;
- no new feature or workflow dependency should be added to PLT-ENTRY, PLT-CARE, or PLT-RELEASE; PLT-MERGE is already retired from the canonical path.

## Migration freeze

The four governance features are frozen for dependency growth while collapse is evaluated:

- `PLT-ENTRY` — keep current compatibility behavior; target role is repository inspection/resume utility;
- `PLT-CARE` — keep current compatibility behavior; target disposition is retirement;
- `PLT-MERGE` — already retired as an active gate; existing deterministic checks may be reused only as internal helper code, never as a restored authority/projection layer;
- `PLT-RELEASE` — keep current release invariants; target role is deterministic release projection/helper.

Freeze does not retire or bypass any current safety requirement.
## Canonical shadow shape

The shadow input binds one delivery epoch to exact identities plus existing merge and release evidence.
The output contains:

```text
DELIVERY_STATE
version: 1
mode: SHADOW_READ_ONLY
authority: PRODUCTION_RC_ONLY
stageCandidate: BLOCKED | MERGE_READY_CANDIDATE | RELEASE_READY_CANDIDATE | RELEASE_COMPLETE_CANDIDATE

merge.readyCandidate
release.readyCandidate
release.completeCandidate
release.readinessBlockers[]
release.completionBlockers[]
evidenceGraph
```

The projection is evidence, never an authorization receipt.

## Merge projection

For shadow parity only, the evaluator reuses existing deterministic exact-candidate merge checks. This does not reactivate PLT-MERGE; the canonical merge gate remains Production/RC under Playbook section AA.
It preserves candidate SHA, target-main SHA, merge-base, exact-head CI, independent audit, PR state, freshness, and expected-head checks.

A positive result is `MERGE_READY_CANDIDATE` only.
Actual merge mutation still requires current Production authority plus late exact-head / target-main revalidation and the existing CAS or serialization protection.
## Release projection

Release readiness is split from release completion.

`RELEASE_READY_CANDIDATE` requires:

- a valid release risk class;
- valid merged-composition evidence;
- explicit release-authorization evidence bound to the intended artifact;
- every risk-policy evidence item required before production mutation.

The canonical CLI resolves `release.featureCode` through `docs/features/feature-registry.json`, derives the effective risk class from `docs/release-risk-policy.json`, and injects that validated policy into the evaluator. Caller-supplied `riskClass` or `requiredEvidence` is non-authoritative and cannot weaken the canonical Class A/B/C path.

`RELEASE_COMPLETE_CANDIDATE` additionally requires promotion evidence and production smoke evidence.
This prevents post-release verification from being incorrectly treated as a prerequisite for pre-release authorization.

## Evidence invalidation

The shadow state consumes the evidence dependency graph governed by `TRANSITIVE_EVIDENCE_INVALIDATION`.
When an identity changes, only evidence materially bound to that identity and its downstream dependents become stale.
Unrelated evidence remains consumable.

Examples:

- candidate SHA movement invalidates exact-head CI/spec review/artifact evidence but not unrelated provider authority;
- artifact movement invalidates artifact-bound release authorization;
- promoted runtime movement invalidates promotion/smoke proof without automatically discarding candidate audit evidence.

Missing, malformed, unbound, cyclic, or stale evidence fails closed.
## Shadow acceptance before cutover

Cutover must not occur merely because the new evaluator exists.
For representative delivery states, compare old-path conclusions with `DELIVERY_STATE` and prove:

1. every old blocking invariant is represented;
2. no new projection can authorize mutation;
3. exact-head / main / artifact / provider movement invalidates only materially dependent evidence;
4. release risk Class A/B/C requirements remain fail-closed;
5. explicit production authorization remains mandatory;
6. post-release smoke and rollback identity remain preserved;
7. old and shadow paths disagree only where the old path is demonstrably stale or duplicative.

After shadow acceptance, cutover may remove the governance wrappers while retaining the underlying deterministic checks.

## Intended post-cutover shape

```text
SOP / Case Law
      -> Release Center
      -> DELIVERY_STATE
      -> deterministic tools
      -> Git / GitHub / Cloudflare / D1
```

`PLT-ENTRY`, `PLT-CARE`, `PLT-MERGE`, and `PLT-RELEASE` must not survive as independent authority layers after cutover.
Historical specifications and case evidence remain available for provenance.
