---
title: AI Data Change-Set Control Plane
document_type: FEATURE_SPEC
feature_id: ai-data-change-set-control-plane
feature_kind: FOUNDATION
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved 2026-09-23 controlled GPT data mutation workflow
surfaces: pino-core, pino-team-os
---

# AI Data Change-Set Control Plane


### V2 reconciliation and domain-invariant hardening

- Every V2 AI destination write carries an exact apply-attempt provenance marker. V2/update reconciliation may infer `APPLIED` only when exact target state **and** exact current attempt provenance are both present. Any independent mutation clears prior AI provenance, including an identical-state rewrite. Historical pre-V2 create-only Change Sets that lack capability identity/provenance retain the original v1 exact-target reconciliation rule for their deterministic record IDs; this compatibility exception never applies to update operations or V2 plans.
- Registered AI capabilities reuse destination-domain preconditions. In particular, `operating_term.create` is gated by the canonical active-Center invariant; AI may not create Terms under inactive Centers.

## Scope classification
PLT-AI-DATA is a PLATFORM FOUNDATION for AI-originated proposed data mutations. It does not take semantic ownership from destination domains.

## Intent
Allow GPT and trusted automation to prepare structured PINO data changes without Production mutation authority. Founder review in BO is the authority boundary that converts an immutable proposal into an official write.

## Behavior
- Internal submit-only callers persist typed create-only v1 operations as PENDING_APPROVAL.
- Submission stores normalized plan, target resources, preview, validation, idempotency identity, and SHA-256 plan hash.
- Submission never touches destination business tables.
- Founder BO can list, inspect, reject, reconcile, or approve the exact stored plan.
- Approval revalidates current DB truth and binds to exact plan_hash.
- Apply uncertainty is reconciled from observable state before retry. Blind retry is forbidden.

## Domain Rules
1. GPT/automation cannot self-approve.
2. v1 is create-only: no raw SQL, arbitrary table names, UPDATE, DELETE, or DDL.
3. Destination tables are compiled from a code-owned logical resource registry.
4. Change Sets dedupe by idempotency_key plus request fingerprint.
5. Stored plans are immutable.
6. Approval is compare-and-set on PENDING_APPROVAL plus exact plan_hash.
7. Destination writes and terminal APPLIED receipt use one D1 batch.
8. APPLIED and REJECTED are terminal.
9. APPLYING or OUTCOME_UNKNOWN may return to approval only after reconciliation proves zero proposed target rows.
10. Partial or mismatched target evidence remains OUTCOME_UNKNOWN.

## UX Implications
BO System exposes AI Data Inbox with source, purpose, status, operation count, destructive count, destination tables, exact plan hash, normalized records, reconciliation evidence, and apply receipt. Approve & Apply appears only for pending proposals.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity
- Owner: pino-core src/modules/ai-data.
- Canonical entity: ai_change_sets UUIDv7.
- Initial resources: operating_term -> terms; operating_term_week -> term_weeks.
- Existing Operating Cycle constraints remain authoritative.
- New resource adapters require explicit code, validation, tests, and review.

### F2. Access Control, Actor Context, and Trust Zone
- Proposal caller: internal Worker service-binding caller; submit only.
- Founder: existing canonical Founder role; list/get/approve/reject/reconcile.
- Proposal transport is internal and not exposed by default public fetch.
- Founder actions use existing FounderControlPlane after principal resolution and active GLOBAL Founder-role verification.
- UI visibility is not authorization.
- Deny: public apply, non-Founder apply, raw SQL/table names, unsupported ops/resources, stale hash, blind retry.

### F3. Lifecycle and Time
PENDING_APPROVAL -> APPLYING -> APPLIED.
PENDING_APPROVAL -> REJECTED.
APPLYING -> OUTCOME_UNKNOWN.
APPLYING|OUTCOME_UNKNOWN -> PENDING_APPROVAL only after zero-row reconciliation.
OUTCOME_UNKNOWN -> APPLIED when all exact rows are present.
All timestamps are UTC ISO instants.

### F4. Mutation Safety, Idempotency, and Concurrency
- Unique idempotency_key plus SHA-256 request fingerprint.
- Exact plan_hash approval.
- Compare-and-set approval claim.
- Fresh validation before side effect.
- Single D1 batch for destination inserts plus APPLIED receipt.
- Reconcile-before-retry for ambiguous outcomes.
- Concurrent domain conflicts fail rather than overwrite.

### F5. Audit and Change Provenance
ai_change_sets stores proposal source, plan/hash, validation, preview, Founder actor, apply attempt, applied receipt, rejection reason, and reconciliation evidence. Terminal rows are protected by DB triggers.

### F6. Policy, Configuration, and Decision Ownership
INVARIANT: GPT cannot self-approve; v1 create-only; logical resource registry only; exact-hash Founder approval; no blind retry.
POLICY: none in v1.
OPERATIONAL_DECISION: Founder approves or rejects one Change Set.
DEPLOYMENT_CONFIG: service bindings may grant submit-only access and never apply authority.

### F7. Errors, Observability, and Operational Failure
Use canonical PLATFORM validation/conflict/not-found/database-unavailable errors. Persist uncertainty durably rather than infer target state from transport failure. Do not persist secrets.

## Acceptance Criteria
- Proposal submission causes zero destination-table writes.
- BO lists and inspects exact proposal.
- Founder exact-hash approval atomically creates registered target records.
- Reject is terminal and creates no target records.
- Stale hash is rejected.
- Exact retries dedupe; idempotency-key drift conflicts.
- No-write reconcile returns to approval without auto-retry.
- Fully-present exact rows reconcile to APPLIED without replay.
- Unsupported/destructive operations fail closed.
- Public/default HTTP cannot perform proposal/apply operations.

## Non-goals
Arbitrary SQL; generic UPDATE/DELETE; GPT-authored schema migration; autonomous approval; credentials/secrets; Production release authority.

## Technical Readiness
Initial v1 adapters are Terms and TermWeeks. Additional resources are separate bounded slices. Depends on canonical Founder Access Control and existing Operating Cycle persistence constraints.

## Related
- docs/platform-foundations.md
- docs/feature-governance.md
- docs/features/approved/tos-access-control.md
- docs/features/approved/ai-data-change-set-control-plane-runtime-handoff-v1.md

## V2 Founder AI Mutation Substrate amendment — 2026-10-12
PAP-487 authorizes a bounded evolution of the approved foundation while preserving all v1 stored Change Sets and authority separation.

- The v1 create-only rules above remain authoritative for historical v1 proposals; V2 does not reinterpret old plans.
- AI may acquire a bounded current snapshot of registered logical resources plus capability descriptors. Snapshot access is read-only and is not a database browser.
- A Change Set may bind a deterministic snapshot state hash/scope, exact capability versions, and immutable canonical snapshot evidence. Submission and Founder apply fail closed when that bound truth is stale; every operation in a snapshot-bound V2 plan must be covered by the selected direct/parent scope, and the apply batch atomically fences all destination writes on the persisted snapshot evidence.
- The logical-resource registry becomes an explicit capability registry. Every non-create operation requires a code-owned, versioned, domain-specific adapter and validator; arbitrary table names/SQL remain forbidden.
- V2 proof is extended by PAP-601 to prove the shared logical-resource command envelope `update(resourceType, id, patch)` using one explicit code-owned descriptor: `operating_term` with only the `displayName` patch. The descriptor binds `expectedUpdatedAt`, maps to the narrow domain adapter `operating_term.update_display_name`, and rejects unknown resources, extra fields and unsupported mutations. This is not unrestricted UPDATE or a generic CRUD engine. Center, code, temporal bounds, and TermWeek topology remain outside the admitted patch. The update remains snapshot-bound, exact-plan authorized, replay-safe, and supports explicit reverse-update cleanup for disposable E2E data.
- Sanctioned proposal creation is available through the internal AI binding and a Founder-authenticated facade. Neither path can self-approve; exact-plan Founder approval remains a separate privileged action.
- ChatGPT conversation is the primary Founder operating surface. The AI Data Inbox remains optional inspection/history/recovery and fallback review presentation only; it is not required for the read → propose → exact Founder Apply → receipt → reread happy path. Core retains Change Set lifecycle, freshness checks, deterministic execution, receipts and reconciliation.
- DELETE, DDL, unrestricted UPDATE, a generic CRUD engine, raw DB credentials and autonomous AI approval remain non-goals. The shared command envelope is generic in shape only; resource descriptors remain the code-owned allowlist and PAP-601 admits only the `operating_term` `displayName` patch.
- Privileged V2 Founder Apply is materially audited through the shared `audit_events` foundation using the stable action taxonomy defined by the V2 handoff. Required audit event inserts are in the same atomic correctness boundary as destination mutation and terminal APPLIED receipt; receipts/provenance do not substitute for audit.

V2 implementation authority: `docs/features/approved/ai-data-change-set-control-plane-runtime-handoff-v2.md`.
