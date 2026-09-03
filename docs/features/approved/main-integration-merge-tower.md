---
title: Main Integration Merge Tower
document_type: FEATURE_SPEC
feature_code: PLT-MERGE
feature_id: main-integration-merge-tower
feature_kind: GOVERNANCE
domain: PLATFORM
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved 2026-09-02 merge-tower boundary
surfaces: pino-core, pino-team-os, pino-web
---

# Main Integration Merge Tower

## Intent

Make branch-to-main integration a separate governed lane from implementation work so PRE-MAIN evidence is generated against the freshest relevant main context and is not repeatedly invalidated by parallel development.

The implementation session ends at `DEV_HANDOFF_READY`. `PLT-MERGE` owns the path from that handoff to `MERGE_READY` and canonical-main integration.
## Canonical flow

`DEV_HANDOFF_READY -> refresh main -> drift classify -> reconcile when needed -> exact candidate CI -> independent PRE-MAIN audit -> freshness gate -> MERGE_READY -> merge`.

Main movement after an audit does not automatically require a full new audit. GPT first classifies the delta against the audited candidate's load-bearing paths/contracts. Non-relevant drift may retain the audit after bounded freshness validation; material contract/security/correctness drift or a changed candidate SHA requires fresh review.

## Role boundary

GPT owns integration orchestration: selecting the candidate, refreshing Git state, drift classification, reconcile/restack/rebase, conflict resolution, CI interpretation, fixing findings, evidence repair, and merge execution when otherwise authorized.

Codex has one permitted role only: fresh independent PRE-MAIN reviewer. Codex MUST NOT implement product/runtime changes, fix bugs or audit findings, reconcile/restack/rebase branches, resolve conflicts, edit candidate evidence, choose merge order, orchestrate Merge Tower, deploy, or perform release work.

`audit:pre-main` produces exact-context independent review evidence only; it never authenticates or grants merge authority. Caller-supplied `PLT_MERGE` execution-authority claims are rejected. PLT-MERGE remains the external workflow owner that accepts fresh evidence, rechecks live main/CI, and performs merge.

## Merge freshness invariant

A PASS binds the exact candidate SHA, audited main SHA, merge-base, Core authority SHA, patch-id, PLT-ENTRY fingerprint, risk tier, and reviewer pass context. If any load-bearing identity changes, the tower must re-evaluate freshness before merge.
## Platform Foundations Review

### F1. Domain Authority and Canonical Identity
PLT-MERGE owns branch-to-main integration governance only. Feature/domain semantics remain with their canonical owners; PLT-ENTRY remains entry/drift authority and PLT-RELEASE remains main-to-production authority.

### F2. Access Control, Actor Context, and Trust Zone
Queue position, CI state, or audit PASS never grants runtime/business permission. Merge credentials remain an engineering control-plane concern.

### F3. Lifecycle and Time
All merge evidence is point-in-time. Candidate/main movement triggers freshness classification before continued use.

### F4. Mutation Safety, Idempotency, and Concurrency
Only one candidate may occupy the final audit-to-merge critical section for a repository at a time. Main movement invalidates that critical section until freshness is re-established.

### F5. Audit and Change Provenance
Every authoritative review binds immutable Git/context evidence. Accepted HOLD evidence remains monotonic for the candidate SHA; changing main or other audit-context fields cannot clear a confirmed HOLD, and remediation requires a new candidate SHA.

### F6. Policy, Configuration, and Decision Ownership
Merge sequencing and reviewer restrictions are engineering invariants, not Founder business policy.

### F7. Errors, Observability, and Operational Failure
Ambiguous candidate identity, stale main, unresolved destructive drift, missing exact-head CI, unavailable independent review, or changed audit context fail closed.
## Acceptance criteria

- implementation agents stop at `DEV_HANDOFF_READY` and do not claim merge authority;
- PRE-MAIN runner rejects caller-asserted merge authority, hard-binds online review to live main, and requires exact-head CI success from the configured canonical workflow identity/path and exact PR/main context;
- GPT performs all implementation, bug/finding fixes, reconcile/restack/rebase, evidence repair, merge sequencing, and merge orchestration;
- Codex invocation is restricted to the independent PRE-MAIN reviewer adapter;
- Merge Tower refreshes current main before authoritative audit and rechecks freshness immediately before merge;
- main drift is classified before deciding whether prior audit evidence is stale;
- changed candidate SHA or load-bearing context cannot reuse an old PASS;
- merge remains separate from PLT-RELEASE and never implies production authorization.

## Non-goals

- no production deployment or traffic promotion;
- no domain/business authority;
- no Codex implementation/fixer/reconcile role;
- no assumption that every main movement requires a full audit rerun;
- no bypass of explicit Founder merge approval where another contract requires it.
