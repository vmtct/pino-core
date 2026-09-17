---
title: Merge Governance Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: merge-governance
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved parent feature spec
parent_spec: docs/features/approved/merge-governance.md
---

# Merge Governance Runtime Handoff v1

## Purpose
Integrate the approved PLT-MERGE contract into the real merge execution path. Parent spec authority wins on conflict.

## Scope
Wire exact readiness evidence into merge orchestration, immediate freshness revalidation, expected-head protected merge execution, and merge provenance.

## Non-goals
No staging, D1 mutation, deployment, release, production promotion, or autonomous merge queue.

## Dependencies and prerequisites
PLT-ENTRY exact entry/drift evidence, exact-head CI, canonical PRE-MAIN audit, GitHub PR state, and PLT-RELEASE separation.

## Module and ownership boundary
Core owns merge-governance contracts and evaluator. Application repos only consume them; merge mutation remains in the authorized orchestrator/connector path.

## Canonical model and contracts
Inputs: candidate SHA, target-main SHA, merge base, CI run, audit verdict, integer P0/P1 counts, freshness, PR mergeability, expected head SHA. Output: DEV_HANDOFF_READY or MERGE_READY plus blocking reasons.
## Persistence and migration
NOT_APPLICABLE: PLT-MERGE stores no product data and adds no migration.

## Access and trust boundary
Only authenticated repository tooling with merge permission may mutate Git history. CI, feature code, UI state, or audit prose alone never grants merge authority.

## Lifecycle and time
DEV_HANDOFF_READY → fresh exact evidence → MERGE_READY → merge result. Candidate/main/authority movement invalidates readiness and requires revalidation.

## Mutation safety, idempotency, and concurrency
The evaluator is read-only. Future merge execution must enter a shared repository merge-serialization boundary (or use an equivalent atomic target-main compare-and-swap), re-read target main inside that boundary, then bind expected_head_sha. It must reject moved head/main/non-mergeable state before mutation and serialize the exact PR mutation attempt.

## Audit and provenance
Persist or report PR, candidate, target main, merge base, CI run, trusted audit result, freshness evidence, expected head SHA, and resulting merge SHA.

## Policy and configuration implications
Engineering governance only. Production policy remains under PLT-RELEASE.

## Team Surface Decision
NOT_APPLICABLE: no staff-facing UI/navigation is introduced by this runtime handoff.

## Errors and observability
Missing/malformed evidence, audit HOLD/P0/P1, stale authority, drift, conflict, non-mergeable PR, or connector failure must fail closed with explicit reason codes.

### Shadow evidence invalidation graph
A read-only shadow evaluator may materialize evidence dependency status as `VALID`, `STALE`, `UNKNOWN`, or `ABSENT` under the Production Playbook `TRANSITIVE_EVIDENCE_INVALIDATION` invariant. It does not create `MERGE_READY`, invalidate canonical RC evidence, trigger reruns, or mutate repository/provider state. Missing bindings, missing upstream evidence, and dependency cycles fail closed as non-consumable shadow evidence. Promotion from shadow observation to canonical freshness consumption requires a separate Production authority transition.

## Required tests
Unit tests for complete PASS, missing/malformed P0/P1, audit findings, head drift, stale freshness, and non-mergeable PR; integration tests for pre-mutation freshness, expected-head rejection, and the two-concurrent-PR target-main race where the second mutation must fail/revalidate after the first advances main.

## Validation commands
`npm run verify:feature-contracts`; `npm run verify`; exact-head CI; fresh independent PRE-MAIN audit.
## Release risk classification
Class A governance/tooling unless future implementation introduces a stronger canonical signal. Merge completion still grants no production authority.

## Rollout and rollback safety
Land Core governance and orchestration wiring before app-repo adoption. Rollback may remove orchestration wiring only while preserving fail-closed merge boundaries; no production rollback is authorized here.

## Implementation stop conditions
Stop on ambiguous authority, missing trusted audit evidence, unresolved main/head drift, unknown PR state, unavailable exact-head protection, or any need to invent release authority.

## Definition of Done
The real merge path consumes the canonical evaluator, acquires repository merge serialization (or equivalent atomic target-main guard), rechecks target-main/freshness inside that boundary immediately before mutation, binds expected_head_sha, records provenance, passes integration tests, and has no unresolved P0/P1 findings. Only then may PLT-MERGE be promoted to LOCAL_INTEGRATED.

## Independent audit
Require a fresh independent spec ↔ orchestration ↔ connector behavior ↔ tests PRE-MAIN audit on the exact candidate and current main before integration is accepted.