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

Historically, the Founder’s 2026-09-04 instruction established PLT-MERGE as an authority-first merge-governance boundary. That decision is retained here only as provenance. It was superseded on 2026-09-17/18 by the Founder-approved simplified engineering lifecycle, under which RC/Production applies the Merge Gate directly and no standalone PLT-MERGE projection or authority layer exists.

This retired record grants no current governance, merge, review, release, or production authority.

## Issue #553 Founder amendment — 2026-09-05

The Founder restores unresolved P1 as a merge blocker exactly like P0, reversing only the severity semantics of PR #505. P1-only HOLD must use the existing durable candidate-bound failure status and require fresh remediation/disproof evidence on a new candidate after an anchored HOLD. Unresolved P1 is not `SHIP_WITH_DEBT` eligible. The evaluator reports `P1_BLOCKING` when P1 is nonzero; P0=0/P1=0 remains eligible subject to every other gate.

Trust-root, freshness, reviewer identity, candidate binding, and durable-status hardening remain required. Historical debt remains unchanged. P2/LOWER may be deferred only when separate applicable governance explicitly permits it. This amendment authorizes only the bounded local governance implementation for issue #553; it grants no merge or release authority.

## Historical intent

PLT-MERGE was designed to model the exact-candidate transition from builder handoff to canonical main. That design is retired and non-operative.

## Historical lifecycle

The former design placed current-main reconcile, PRE-MAIN review, freshness validation, `MERGE_READY`, and merge execution behind PLT-MERGE. The current lifecycle no longer does so. RC/Production now establishes the Merge Gate directly from current candidate/head, target-main, relevant merge base/drift, candidate-bound CI, the one selected independent-review result when applicable, PR mergeability, unresolved blocking defects/holds, and exact-head/CAS mutation safety.

Historical PRE-MAIN-specific wording in this document is provenance only. Current review selection and authority come from the canonical Production Playbook. Merge-to-main still never implies staging, D1 mutation, deployment, release, or production authority.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity
Historically, Core owned PLT-MERGE identity and lifecycle vocabulary. That identity is now retired. Application repositories must follow the current canonical Production lifecycle and must not revive PLT-MERGE as a competing merge state or authority layer.

### F2. Historical Access Control and Trust Boundary
The retired design emphasized that no feature code, CI badge, reviewer prose, or projection alone could grant merge authority. That lesson remains valid, but current authority semantics come only from the canonical Production Playbook and Merge Gate.

### F3. Historical Lifecycle and Time
The retired design treated readiness as point-in-time and required rechecking candidate/main state before mutation. Current RC/Production preserves the same safety principle directly through the Merge Gate without materializing a PLT-MERGE state.

### F4. Historical Mutation Safety, Idempotency, and Concurrency
The retired evaluator was read-only. Its durable safety lesson is preserved by the current canonical Merge Gate: immediately before mutation, RC/Production re-attests current head/main/mergeability and uses exact-head/CAS protection through the authorized GitHub merge path. This retired spec does not define or own that execution.

### F5. Historical Provenance
The former design tracked candidate/main/merge-base, CI/review/freshness evidence, PR identity, and resulting merge SHA. Current provenance requirements come from the canonical Production Playbook.

### F6. Historical Policy Ownership
The former PLT-MERGE slice was engineering governance only. It is now retired; current merge policy is owned directly by Production/RC, while release policy remains separate.

### F7. Historical Failure Semantics
The retired design failed closed on missing or stale evidence, moved head/main, unresolved blocking findings, conflict, or non-mergeable state. Current failure semantics are defined by the canonical Merge Gate, not by this document.

## Historical acceptance criteria

These criteria describe the retired design and are non-operative. The durable safety lessons retained by the current lifecycle are: exact candidate/head identity, current target-main/drift awareness, candidate-bound CI, one selected independent-review result when applicable, PR mergeability, no unresolved blocking defects/holds, and exact-head/CAS-safe merge mutation. The retired evaluator and `LOCAL_INTEGRATED` transition are not current gates.
