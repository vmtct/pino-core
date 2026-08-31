---
title: Cross-Project Slice Care Coordination
document_type: FEATURE_SPEC
feature_code: PLT-CARE
feature_id: cross-project-slice-care-coordination
feature_kind: GOVERNANCE
domain: PLATFORM
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved 2026-08-31 cross-project slice ownership transparency
surfaces: pino-core, pino-team-os
---

# Cross-Project Slice Care Coordination

## Intent

Make active feature ownership visible across independent ChatGPT Projects and coding sessions.

A feature's product identity, delivery checkpoint, and current care owner remain separate concepts:

- Feature Registry answers what the feature is.
- Delivery Checkpoint answers how far delivery has progressed.
- Slice Care answers which ChatGPT Project is currently coordinating material work.

Chat/session history is not the care authority.

## Project identities

Canonical Project Codes are version-controlled in `docs/features/care/project-registry.json`:

- `PRJ-TPP` — Toppi
- `PRJ-PSP` — Piner Space
- `PRJ-PNR` — Pinoria
- `PRJ-WFM` — Workforce
- `PRJ-PLT` — Production / Core

A Project Code identifies the coordinating ChatGPT Project, not the product domain. A Project may support a dependency outside its home domain when the Founder directs it.

## Care record

Active care is coordination metadata stored as one GitHub issue per feature in the canonical Core repository with exact title:

`[PINO-CARE] <featureCode>`

The issue body carries a machine-readable V1 record and a human-readable summary.

A record contains feature identity, Project Code/name, repository, branch, optional PR, lease duration, claim time, and heartbeat time.

Care metadata grants no product authority and no release authorization.

## Lease and freshness

The default lease is 12 hours.

Freshness is the newest of:
- explicit care heartbeat;
- open PR update time;
- care branch commit time.

Expired care becomes `STALE`. A stale claim does not permanently lock a feature and may be reclaimed through the governed entry flow.

## Collision behavior

Before material edits, PLT-ENTRY must report care status.

- Same active Project owner: material care guard PASS.
- Unclaimed feature: claim required before material edits.
- Active different Project owner: material edits blocked; dependency support/read-only audit only.
- Stale claim: reclaim/takeover required.
- Unknown Project identity: Project Code required.
- Care backend unavailable: lookup/reconciliation required before material edits.

Founder-approved transfer is explicit and requires a concrete reason. Silent takeover is forbidden.

## Commands

- `npm run delivery:care -- status --feature <code> --project <project>`
- `npm run delivery:claim -- --feature <code> --project <project>`
- `npm run delivery:heartbeat -- --feature <code> --project <project>`
- `npm run delivery:release -- --feature <code> --project <project>`
- `npm run delivery:care:list`
- `npm run delivery:enter -- --feature <code> --project <project>`

`PINO_PROJECT_CODE` may supply the Project Code non-interactively.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity
Core owns Project Code definitions and feature identity. Care never changes `featureId`, `featureCode`, or domain ownership.

### F2. Access Control, Actor Context, and Trust Zone
Care uses repository-level GitHub metadata available to authorized development agents. It does not grant runtime permissions, Cloudflare access, D1 access, or production authority.

### F3. Lifecycle and Time
Claims are leases, not permanent locks. Freshness is evidence-driven and stale claims are explicitly surfaced.

### F4. Mutation Safety, Idempotency, and Concurrency
Status lookup is read-only. Claim/heartbeat/release mutate only GitHub coordination issues. Existing active foreign claims fail closed unless explicit Founder-approved transfer is supplied.

### F5. Audit and Change Provenance
GitHub issue history, branch/PR references, Project Code, timestamps, and transfer reasons provide durable provenance across expired chat sessions.

### F6. Policy, Configuration, and Decision Ownership
Project identity and care coordination are engineering-governance configuration, not Founder Policy Center business policy.

### F7. Errors, Observability, and Operational Failure
Unknown Project Codes, unavailable care backend, active collisions, invalid transfers, and stale claims are explicit in CLI and PLT-ENTRY output.

## Acceptance criteria

- Every configured Project Code is unique.
- `delivery:enter` reports current care owner and material-edit guard.
- Unclaimed work requires an explicit Project identity and claim before material edits.
- Active foreign care produces a collision and blocks duplicate material work.
- Care can be heartbeated, released, reclaimed after staleness, or Founder-transferred.
- Care lookup can list claims across all domains.
- PR metadata supports `Project-Code`, with a cutover timestamp that does not retroactively fail old PRs.
- Core tests exercise claim, collision, transfer, stale lease, heartbeat, and release without live GitHub mutation.
- No staging, production, Cloudflare, or D1 mutation is performed by this feature.

## Rollout

Land Core governance/tooling first, then wire Team OS to the same commands. Existing feature PRs created before the configured Project-Code cutover are grandfathered; newly created material PRs must declare a valid Project Code.
