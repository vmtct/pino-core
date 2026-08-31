---
title: Delivery Entry Governance
document_type: FEATURE_SPEC
feature_code: PLT-ENTRY
feature_id: delivery-entry-governance
domain: PLATFORM
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved 2026-08-31 persistent delivery-entry standard
surfaces: pino-core, pino-team-os
---

# Delivery Entry Governance

## Intent

Make repository state, not chat history, the durable memory for PINO feature delivery.

A new coding session must be able to receive a terse instruction such as `continue`, `triển tiếp`, or `finish it`, resolve the governed feature, reconcile stale assumptions against current Git state, and resume from the first unproven gate.

The Founder is never required to remember or provide branch names, migration numbers, PR numbers, or canonical feature IDs.

## Canonical identifiers

`featureId` remains the stable machine identity. `featureCode` is the short operator vocabulary and `domain` groups ownership. Migration numbers, permissions, routes, PRs, and release phases remain separate identifiers.
## Required entry behavior

For material repository work, including continuation intent, an agent must:

1. inspect the current repo, branch/worktree, dirty state, and remote `main`;
2. resolve `featureCode` + `featureId` from explicit input, branch naming, or a persisted delivery checkpoint;
3. read the canonical registry, spec, handoff, dependencies, and relevant ADRs;
4. treat persisted delivery checkpoints as evidence pointers, never authority;
5. compare checkpoint Git assumptions with current remote state;
6. flag drift and reconcile it before material edits;
7. determine the allowed work mode from canonical readiness;
8. resume at the first gate that is not independently proven.

If resolution is ambiguous, the tool must fail closed and show candidates rather than invent ownership.

## Continuation intent

The phrases `continue`, `continue build`, `finish`, `proceed`, `go ahead`, `tiếp tục`, `triển`, `triển tiếp`, `ok triển`, and equivalent terse continuation instructions trigger entry reconciliation automatically.

Conversation history may help discovery but is non-authoritative. A previously reported PASS is stale when its source SHA, artifact, migration pre-state, or relevant dependency changed.

## Delivery checkpoint

A feature may persist a checkpoint under `docs/features/delivery/`. Checkpoints record the last known delivery stage, repository evidence, environment gate statuses, and next expected gate.

Missing checkpoint data is `UNKNOWN`, not PASS. Checkpoints must never authorize production deployment by themselves.
## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Core feature governance owns `featureId`, `featureCode`, and `domain`. Application repositories consume this authority and do not create conflicting local feature identities.

### F2. Access Control, Actor Context, and Trust Zone

This feature is developer/governance tooling and grants no runtime permission. It must not treat a feature code or checkpoint as authorization to access protected environments.

### F3. Lifecycle and Time

Delivery status is point-in-time evidence. Remote-main movement, dependency movement, or changed release artifacts invalidate assumptions that depend on the old state.

### F4. Mutation Safety, Idempotency, and Concurrency

The entry command is read-only by default. Optional checkpoint initialization is explicit and bounded to governance files. No staging or production mutation is performed by the entry gate.

### F5. Audit and Change Provenance

Git commits, PRs, CI runs, release evidence, and checkpoint evidence remain attributable. Checkpoints must carry concrete evidence rather than conversational claims.

### F6. Policy, Configuration, and Decision Ownership

Feature naming and entry behavior are governance invariants, not Founder Policy Center business policy. Domain-prefix mappings are version-controlled governance configuration.

### F7. Errors, Observability, and Operational Failure

Ambiguous feature resolution, missing registry authority, stale checkpoints, missing remote state, and invalid domain/code mappings fail closed with explicit diagnostics.
## Non-goals

- No workflow engine or autonomous production scheduler.
- No replacement for feature specs, handoffs, ADRs, CI, or release audits.
- No inference that `IMPLEMENTED`, merged, or green CI means production.
- No use of migration numbers or PR numbers as feature identity.
- No requirement that the Founder provide technical identifiers in ordinary instructions.

## Acceptance criteria

- Every registered feature has a unique `featureCode` and valid `domain`.
- CI validates code/domain prefix consistency.
- `npm run delivery:enter` resolves explicit feature code or feature ID.
- Branch names containing a canonical feature code resolve automatically.
- Persisted checkpoints are schema-validated and cross-checked against the registry.
- Stale recorded main SHA is surfaced as drift rather than silently trusted.
- Ambiguous continuation fails closed with candidate features.
- Core `AGENTS.md` requires entry reconciliation before material continuation work.
- Team `AGENTS.md` points application work back to the same Core entry authority.

## Rollout

Land this as governance/tooling only. It does not mutate D1, Cloudflare, staging, or production. Existing feature work remains valid but must use the new entry vocabulary after the governance change is merged.