---
title: Pinoria Full UI v1 Pre-Governance Branch Intake
spec_status: APPROVED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Recorded legacy intake evidence; not standalone implementation authority
---

# Pinoria Full UI v1 Pre-Governance Branch Intake

## Identification

- Repository: `pino-team-os`
- Branch: `prototype/pinoria-full-ui-v1`
- Snapshot date: 2026-08-26
- Branch head SHA: `d30614f` (locally fetched remote ref)
- Canonical `main` SHA at intake: `1f04def`
- Original intent: Founder-review prototype for Pinoria Ops/Studio and independent TV clients.
- Current observed state: 194-file divergence, roughly 18k insertions and 4k deletions; explicitly mock/interaction-only.

## Entry classification

- Entry class: `PRE_GOVERNANCE_BRANCH`
- Candidate canonical featureId: `pinoria-house-rollout`
- Existing registry readiness: new feature registered by the same delivery window.
- Current canonical spec authority: `docs/features/approved/pinoria-house-rollout.md`.
- Review surface: branch-local Founder/TV routes.

## Relationship to current main

The branch diverges substantially and deletes current BO, private Core adapters, canonical TOS shell, middleware, and governance docs. Current main already contains the canonical Arrival Desk, private Core bindings, BO onboarding, host boundaries, and shell foundation. The branch must not be merged, rebased, or cherry-picked wholesale.

## What the branch contains

### Product / UX findings

Reusable: independent staff and TV clients; calm arrival/departure staging; ambient House motion graph/navmesh; social spacing; visible reconnect state; layered character renderer; first-choice scene; terminology lock for Check-in/Check-out.

### Runtime code

Candidate visual-only ports after reconciliation:

- `app/pinoria-tv/ambient-house-motion*.ts`
- `app/pinoria-tv/ambient-house-navmesh.ts`
- `app/pinoria-tv/ambient-house-scene.tsx`
- `app/pinoria-tv/ambient-house-runtime.tsx`
- `app/pinoria-tv/ambient-social-simulation.tsx`
- `app/pinoria-tv/arrival-scene.tsx`
- `app/pinoria-tv/departure-scene.tsx`
- `app/pinoria-tv/pinoria-stage.tsx`
- rendering-only parts of `prototype-assets.tsx`

### Persistence / migrations

None canonical. Global-memory presence/relay/session stores are prototype-only and cannot be reused as truth.

### Authentication / authorization / trust

Branch-local staff guards and relay routes conflict with current Cloudflare/Core boundaries. They must not be reused.

### Tests / validation

The branch offers visual review evidence but no canonical Core persistence, security, outbox, concurrency, reconnect, or 40-character contract test evidence.

## Current-doctrine conflict check

- F1: `CONFLICT` — app-local memory owns presence/character state.
- F2: `CONFLICT` — prototype staff auth and open relays do not implement canonical authorization.
- F3: `GAP` — presentation states exist; canonical lifecycle/time does not.
- F4: `CONFLICT` — in-memory writes have no transactional/idempotent/concurrent guarantees.
- F5: `GAP` — no canonical audit/provenance.
- F6: `GAP` — prototype constants mix presentation and future policy/config.
- F7: `GAP` — reconnect UX exists, but durable recovery and redaction do not.

## Reuse assessment

### Reusable findings

Arrival → ambient → departure sequencing, independent-client model, layered characters, motion graph/navmesh, social spacing, and reception-distance visual treatment.

### Reusable code

Only the rendering/motion candidates listed above, copied selectively and adapted to current main contracts and shell/runtime. No route, store, auth, repository, or configuration file is approved for direct reuse.

### Code that must not be reused directly

All `app/api/pinoria-prototype/**`, `lib/pinoria-prototype/**`, legacy staff/profile/timesheet repositories, branch middleware/env/wrangler/workflows, removed current-main files, mock reward/shop/campaign state, and prototype controller leases.

### Canonical gaps before reuse

Closed by the approved spec, ADR, registered handoff, additive Core migration, private bindings, and current-main reimplementation branch.

## Disposition

Primary disposition: `RECONCILE` for visual findings; `REIMPLEMENT` for all business/runtime/security/persistence behavior.

## Required next action

Implement from current main on isolated branches using the registered handoff; port only reviewed visual modules.

## No-go instructions

Do not merge/cherry-pick the branch, run its routes against shared data, deploy it, preserve its auth/relay as compatibility, or infer authority from branch-local prototype text.

## Reviewer conclusion

- Intake completed by: Codex `/root`
- Date: 2026-08-26
- Founder decision required now: `NO` — the locked brief supplies the reconciled decisions.
- Safe next work mode: `IMPLEMENT`
