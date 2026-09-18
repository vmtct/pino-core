---
title: Merge Governance
document_type: FEATURE_SPEC
feature_code: PLT-MERGE
feature_id: merge-governance
feature_kind: GOVERNANCE
domain: PLATFORM
spec_status: RETIRED
implementation_status: RETIRED
foundation_review_status: COMPLETE
readiness_status: RETIRED
canonical_repo: pino-core
authority: HISTORICAL_ONLY — retired by Founder simplified engineering lifecycle
surfaces: pino-core, pino-team-os, pino-web
---

# Merge Governance

> **RETIRED — 2026-09-18.** The standalone PLT-MERGE readiness projection and merge-authority layer are no longer part of the canonical engineering path. The current lifecycle is `BUILD → CI → SELECT ONE REVIEW MODE → MERGE GATE → DEPLOY / VERIFY`; RC/Production evaluates the Merge Gate directly. This document remains historical provenance only and must not be used to recreate a separate merge authority layer.

## Founder decision provenance

This authority is reconciled from the Founder's direct 2026-09-04 instruction to establish PLT-MERGE as the authority-first merge-governance boundary before any runtime implementation is promoted. That instruction is consumed under the already-canonical `docs/founder-delivery-entry-contract.md` Founder-language rule: a direct Founder instruction may supply or change a business decision, but the decision must be reconciled into the canonical approved spec before runtime implementation becomes merge-ready.

This PR establishes governance authority only. It does not itself implement merge execution, grant production authority, or make PLT-MERGE `LOCAL_INTEGRATED`.

## Issue #553 Founder amendment — 2026-09-05

The Founder restores unresolved P1 as a merge blocker exactly like P0, reversing only the severity semantics of PR #505. P1-only HOLD must use the existing durable candidate-bound failure status and require fresh remediation/disproof evidence on a new candidate after an anchored HOLD. Unresolved P1 is not `SHIP_WITH_DEBT` eligible. The evaluator reports `P1_BLOCKING` when P1 is nonzero; P0=0/P1=0 remains eligible subject to every other gate.

Trust-root, freshness, reviewer identity, candidate binding, and durable-status hardening remain required. Historical debt remains unchanged. P2/LOWER may be deferred only when separate applicable governance explicitly permits it. This amendment authorizes only the bounded local governance implementation for issue #553; it grants no merge or release authority.

## Intent

Own the exact-candidate transition from builder handoff to canonical main without conflating CI, audit, merge, or production authority.

## Lifecycle

Builders stop at `DEV_HANDOFF_READY` after implementation, local verification, immutable candidate push, and exact-head CI request/proof. PLT-MERGE then owns current-main reconcile, authoritative PRE-MAIN audit, freshness validation, `MERGE_READY`, and merge execution.

`MERGE_READY` requires exact candidate SHA, exact current target-main SHA, exact-head CI green, trusted PRE-MAIN PASS with P0=0/P1=0, clean freshness, and mergeable PR context. Any candidate or relevant target-main movement invalidates readiness until the affected gates are reproven.

Codex is reviewer-only. GPT/orchestrator owns implementation, finding remediation, reconcile/restack/rebase, conflict resolution, evidence repair, and merge orchestration. Merge execution must bind `expected_head_sha`.

Merge-to-main authority never implies staging, D1 mutation, deployment, release, or production authority; those remain under PLT-RELEASE.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity
Core owns PLT-MERGE identity and lifecycle vocabulary. Application repositories consume this contract and may not invent competing merge states.

### F2. Access Control, Actor Context, and Trust Zone
Merge authority is granted only by exact evidence evaluated by the orchestrator; no feature code, CI badge, or audit prose alone is authorization.

### F3. Lifecycle and Time
Readiness is point-in-time. Candidate SHA, target main, CI, PR context, and authority freshness are rechecked immediately before merge. The final target-main check MUST occur inside a shared repository merge-serialization boundary, or through an equivalent atomic compare-and-swap guard, so another PR cannot move target main between freshness validation and mutation.

### F4. Mutation Safety, Idempotency, and Concurrency
The implemented readiness evaluator is read-only and cannot mutate Git history. Future merge execution must serialize repository merge mutation (or use an equivalent atomic target-main guard), re-read the exact target-main SHA inside that boundary, and only then merge with exact expected-head protection. Any target-main/head drift or conflict fails closed.

### F5. Audit and Change Provenance
Candidate SHA, target-main SHA, merge base, CI run, audit result, freshness evidence, PR number, and resulting merge SHA remain attributable.

### F6. Policy, Configuration, and Decision Ownership
Merge gates are engineering-governance invariants. Production release policy remains separate under PLT-RELEASE.

### F7. Errors, Observability, and Operational Failure
Missing CI, HOLD/P0/P1 findings, stale authority, moved head/main, unresolved PR context, or non-mergeable state blocks MERGE_READY with an explicit reason.

## Acceptance criteria

- DEV_HANDOFF_READY is builder terminal state, not merge authority.
- MERGE_READY requires all exact evidence gates.
- P0/P1 findings or stale evidence block merge readiness.
- The readiness evaluator fails closed when P0/P1 counts are missing or malformed.
- Future merge execution must revalidate target-main inside a shared serialization boundary or equivalent atomic guard and require expected_head_sha before this slice can be promoted to LOCAL_INTEGRATED.
- Codex has reviewer-only authority.
- Merge never implies release or production authority.
- Automated tests cover PASS and fail-closed readiness decisions.
- Integration tests prove two concurrently audited PRs cannot both merge from the same stale target-main snapshot without the second revalidation failing or recomputing readiness.
