---
title: Merge Governance Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: merge-governance
spec_status: RETIRED
implementation_status: RETIRED
handoff_status: RETIRED
canonical_repo: pino-core
authority: HISTORICAL_ONLY — retired with PLT-MERGE
parent_spec: docs/features/approved/merge-governance.md
---

# Merge Governance Runtime Handoff v1

> **RETIRED — 2026-09-18.** Do not implement this handoff. Exact-head/CAS/fail-closed merge safeguards remain part of the canonical Merge Gate, but no PLT-MERGE projection, evaluator authority layer, or separate merge service is required.

## Historical purpose
This handoff formerly described integrating PLT-MERGE into merge execution. It is retained only as implementation provenance and must not be executed.

## Historical scope
The retired design described readiness evidence, freshness revalidation, expected-head protection, and merge provenance. The safety primitives remain relevant only through the canonical RC/Production Merge Gate; the PLT-MERGE orchestration layer does not.

## Non-goals
No staging, D1 mutation, deployment, release, production promotion, or autonomous merge queue.

## Historical dependencies and prerequisites
The retired design depended on PLT-ENTRY entry/drift evidence, exact-head CI, PRE-MAIN review, GitHub PR state, and PLT-RELEASE separation. Current candidates instead follow the canonical Production Playbook; PRE-MAIN-specific dependency wording here is historical only.

## Historical module and ownership boundary
The retired design assigned merge-governance contracts/evaluator ownership to Core. That evaluator no longer grants readiness or merge authority. Current merge mutation remains subject to RC/Production’s canonical Merge Gate and authorized GitHub mutation path.

## Historical model and contracts
The former evaluator consumed candidate/main/CI/review/freshness/PR evidence and emitted readiness states. It is now fail-closed as `RETIRED`; current Merge Gate conclusions are made directly by RC/Production.
## Persistence and migration
NOT_APPLICABLE: PLT-MERGE stores no product data and adds no migration.

## Access and trust boundary
Only authenticated repository tooling with merge permission may mutate Git history. CI, feature code, UI state, or audit prose alone never grants merge authority.

## Historical lifecycle and time
The former lifecycle was `DEV_HANDOFF_READY → fresh exact evidence → MERGE_READY → merge result`. That PLT-MERGE state machine is retired. Current RC/Production applies the Merge Gate directly and revalidates only evidence materially affected by candidate/main movement.

## Historical mutation safety, idempotency, and concurrency
The retired design required a read-only evaluator plus serialized/atomic merge mutation with expected-head protection. The evaluator is now retired and fail-closed. Equivalent current safety is enforced directly by the canonical Merge Gate and GitHub expected-head/CAS behavior, not by this handoff.

## Historical audit and provenance
The retired design tracked PR, candidate, target main, merge base, CI/review/freshness evidence, expected head SHA, and resulting merge SHA. Current provenance requirements come from the canonical Production Playbook; this handoff creates no authority.

## Historical policy and configuration implications
This handoff formerly described engineering governance only. It is now non-operative; current Production policy and release closure remain governed by the canonical Production lifecycle and PLT-RELEASE where applicable.

## Team Surface Decision
NOT_APPLICABLE: no staff-facing UI/navigation is introduced by this runtime handoff.

## Historical errors and observability
The old design treated malformed/stale evidence, blocking findings, drift/conflict, non-mergeable PR state, and connector failures as fail-closed conditions. Those are retained as safety provenance only; current error semantics come from the canonical Merge Gate.

## Historical required tests
The retired implementation expected unit/integration coverage for evidence failures, drift, mergeability, expected-head rejection, and concurrent-main movement. These test expectations are historical and do not authorize or require reimplementation of PLT-MERGE.

## Historical validation commands
The former validation set included feature-contract verification, full verify, exact-head CI, and PRE-MAIN audit. This is historical provenance only; current validation and review selection come from the canonical Production Playbook and the Founder-approved retirement override where applicable.
## Historical release risk classification
The handoff was formerly treated as governance/tooling. No future implementation is authorized from this document. Merge completion still never grants production authority.

## Historical rollout and rollback safety
The former rollout expected Core governance/orchestration wiring before app-repo adoption. No such rollout is authorized now. Current safety remains fail-closed around exact-head/current-main merge mutation; this retired handoff grants no production rollback or deployment authority.

## Historical implementation stop conditions
The old handoff stopped on ambiguous authority, missing review evidence, unresolved main/head drift, unknown PR state, unavailable exact-head protection, or invented release authority. Those observations remain useful safety provenance, but this handoff itself must not be implemented.

## Historical definition of done
This handoff can no longer reach `LOCAL_INTEGRATED`; PLT-MERGE is retired. Safe merge mutation still requires current-main/head re-attestation and exact-head/CAS protection through the canonical Merge Gate, not through this handoff.

## Historical independent-audit requirement
The former PRE-MAIN audit requirement is non-operative. Current candidates use exactly the review mode selected by the canonical Production Playbook, and Founder-approved retirement items may use the explicitly recorded retirement audit override.