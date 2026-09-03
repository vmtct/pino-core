---
title: Main Integration Merge Tower Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: main-integration-merge-tower
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved parent feature spec
parent_spec: docs/features/approved/main-integration-merge-tower.md
---

# Main Integration Merge Tower Runtime Handoff v1

## Purpose

Establish the enforceable F0 boundary between builder sessions and branch-to-main integration so independent PRE-MAIN evidence is created only after current-main reconciliation.

Parent spec authority wins if this handoff conflicts with it.

## Scope

- make `DEV_HANDOFF_READY` the builder terminal;
- make `audit:pre-main` an exact-context evidence producer with no caller-asserted merge credential; PLT-MERGE owns merge authority externally;
- preserve exact candidate/main/merge-base/CI binding and final freshness checks;
- keep Codex reviewer-only while GPT owns all implementation and integration work.
## Non-goals

- no production deployment or traffic promotion;
- no product/domain semantics;
- no Codex implementation, fixer, reconcile, rebase/restack, evidence-edit, merge-orchestration, or release role;
- no rule that every main movement forces a full audit rerun.

## Dependencies and prerequisites

- `PLT-ENTRY` must remain `LOCAL_INTEGRATED` as exact entry/drift authority;
- `PLT-CARE` must remain `LOCAL_INTEGRATED` for active-work coordination;
- repository CI must expose exact candidate status before authoritative review.

## Module and ownership boundary

Canonical ownership is `pino-core` governance/tooling. PLT-MERGE owns branch-to-main integration only; feature semantics stay with their feature owners, PLT-ENTRY owns entry/drift classification, and PLT-RELEASE owns main-to-production promotion.

## Canonical model and contracts

`DEV_HANDOFF_READY` is the builder terminal. `MERGE_READY` is a downstream state reached only after current-main reconcile, exact candidate CI, independent audit, and freshness recheck. Audit PASS binds exact candidate SHA, main SHA, merge-base, authority SHA, patch-id and PLT-ENTRY fingerprint.
## Persistence and migration

No business schema or migration. F0 changes repository governance, policy JSON, docs, and audit-runner validation only.

## Access and trust boundary

Engineering trust-zone only. Queue position, CI, or audit PASS never grants runtime permission or merge authority. Online PRE-MAIN requires a canonical clean Core authority checkout, live target main, pushed exact candidate, and exact-head successful CI from the canonical workflow identity/path bound to the exact open PR and audited main SHA. Caller-supplied `PLT_MERGE` authority claims are rejected; PLT-MERGE ownership is external workflow governance. Codex receives read-only review data and no mutation authority.

## Lifecycle and time

`DEV_HANDOFF_READY -> refresh main -> drift classify -> reconcile if required -> exact candidate CI -> independent PRE-MAIN -> freshness gate -> MERGE_READY -> merge`. Main or candidate movement is point-in-time drift and must be reclassified before evidence reuse.

## Mutation safety, idempotency, and concurrency

GPT owns all branch mutation and conflict resolution. Only one candidate may occupy the final audit-to-merge critical section for a repository. If main moves during that section, merge readiness is invalid until freshness is re-established.

## Audit and provenance

Every authoritative review records immutable candidate/main/merge-base/authority/patch/entry context. Accepted HOLD remains monotonic for the candidate SHA; changing main or other audit-context fields cannot clear it, and remediation requires a new candidate SHA.

## Policy and configuration implications

All rules here are engineering `INVARIANT`, not Founder business `POLICY`. The Codex hard limit is version-controlled control-plane configuration and cannot be weakened by feature code.
## Team Surface Decision

NOT_APPLICABLE. This slice is engineering governance/tooling and creates no TOS/BO UI or staff runtime surface.

## Errors and observability

Fail closed with stable diagnostics for caller-asserted merge authority, stale/non-canonical target main, unresolved destructive drift, missing/pending/failed exact candidate CI, changed audit context, unresolved candidate-author identity, or unavailable independent reviewer. Do not convert these states into PASS by fallback.

## Required tests

- PRE-MAIN rejects caller-asserted merge authority and reports `EXTERNAL_PLT_MERGE_ONLY` as the merge owner;
- online PRE-MAIN requires canonical live main plus exact-head CI success from the configured canonical workflow identity/path and exact PR/main context; diagnostic/offline review remains non-merge-authoritative;
- Codex direct execution remains restricted to the independent audit runner;
- policy files deny Codex development/fix/reconcile/restack/evidence/merge/release use;
- feature-governance registry/index validation passes.

## Validation commands

- `node --test scripts/independent-pre-main-audit.node-test.mjs`
- `node scripts/verify-codex-audit-only.mjs`
- `npm run verify:feature-contracts`
- `npm run verify`
- `git diff --check`

## Release risk classification

Class A / LOW for this F0 governance-only change: no runtime serving path, schema, auth, external integration, or production traffic mutation. Merge does not authorize any release action.
## Rollout and rollback safety

Governance/tooling only. Rollback is a normal code revert before any dependent Merge Tower implementation relies on the new authority flag. No D1, Cloudflare, or production rollback is involved.

## Implementation stop conditions

Stop rather than invent merge authority when candidate/main identity is ambiguous, destructive drift is unresolved, exact candidate CI is missing, review evidence cannot bind to current context, or another merge moves main inside the final critical section. A candidate that changes its configured canonical CI workflow cannot use that self-modified workflow to prove its own exact-head CI; it requires an external bootstrap path.

## Definition of Done

- Core governance recognizes PLT-MERGE as canonical integration owner;
- builder contract ends at `DEV_HANDOFF_READY`;
- merge eligibility requires external `PLT-MERGE` acceptance of trusted exact-context PRE-MAIN evidence; the runner itself grants no merge authority;
- GPT owns all implementation/fix/reconcile/orchestration work;
- Codex is technically restricted to independent PRE-MAIN review;
- exact focused tests, feature governance, full verify, and CI are green;
- no unresolved P0/P1 remains on the exact candidate.

## Independent audit

This governance change requires fresh independent PRE-MAIN review. Because it changes the audit runner itself, bootstrap review must use the currently trusted canonical authority/external manual path; the candidate copy of the changed runner cannot self-authorize its own PASS.
