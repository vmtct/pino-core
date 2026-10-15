---
title: AI Data Change-Set Control Plane Runtime Handoff v2
document_type: IMPLEMENTATION_HANDOFF
feature_id: ai-data-change-set-control-plane
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved PAP-487 implementation handoff subordinate to the approved AI Data Change-Set Control Plane spec
parent_spec: docs/features/approved/ai-data-change-set-control-plane.md
---

# AI Data Change-Set Control Plane Runtime Handoff v2

## Purpose
Evolve PLT-AI-DATA from its bounded create-only v1 slice into a Founder-directed AI mutation substrate: AI reasons over a fresh bounded snapshot and registered domain capabilities, persists an immutable proposal, and only an explicit current Founder authorization can apply the exact plan.

## Scope
- Bounded read-only snapshot service for explicitly selected Center/Term/TermWeek scope.
- Deterministic snapshot state hash over selected canonical truth plus current capability versions.
- Discoverable code-owned mutation capability descriptors/bindings while destination domains retain semantic ownership; do not materialize a standalone registry platform.
- Preserve `operating_term.create` and `operating_term_week.create`.
- Add explicit `operating_term.update` bounded to `termId + expectedUpdatedAt + displayName` only, plus `operating_term_week.update` bound to current `expectedUpdatedAt` and Operating Cycle invariants.
- Internal AI binding exposes snapshot + submit only.
- FounderControlPlane exposes sanctioned snapshot/proposal facade plus existing list/get/approve/reject/reconcile authority.
- Change Sets may bind snapshot hash/scope, capability versions, and canonical snapshot evidence inside immutable `plan_json` with no v1 storage break. Snapshot-bound V2 plans must prove scope coverage for every create/update target or parent before proposal acceptance.
- ChatGPT conversation is the primary Founder control surface. BO AI Data Inbox is optional inspection/history/recovery and fallback review under PAP-492; it is not required for the read → propose → Apply → receipt → reread happy path.

## Non-goals
No raw SQL, caller-selected table, DDL, unrestricted UPDATE/DELETE, generic CRUD registry, autonomous approval, reusable Founder credentials, domain-semantic ownership in AI, or per-domain bulk UI.

## Dependencies and prerequisites
- `tos-access-control`: canonical active GLOBAL Founder identity and role verification.
- `operating-cycle-foundation`: authoritative Term/TermWeek identity, update semantics, constraints and concurrency token.
- Existing migration 0088 `ai_change_sets` lifecycle/immutability storage.
- Existing Founder facade and BO AI Data Inbox.

## Module and ownership boundary
Core `src/modules/ai-data` owns snapshot composition, discoverable capability descriptors, Change Set lifecycle, freshness validation, execution fences, receipts and reconciliation. Operating Cycle remains owner of Term/TermWeek physical mutation semantics; the Term display-name update statement is exposed from the Operating Cycle boundary rather than generic table CRUD. Team OS remains optional presentation only. AI/GPT owns probabilistic planning only and receives no Founder apply authority.

## Canonical model and contracts
`AiDataSnapshot` contains bounded canonical data, capability descriptors/versions and `stateHash`. `AiDataProposalInput` remains purpose + idempotency key + operations and may additionally bind a snapshot. Registered operations are versioned code-owned capabilities. V2 proof capabilities are Term create, bounded Term display-name update, TermWeek create and TermWeek update. Stored plan hash covers the normalized plan including snapshot/capability binding.

## Persistence and migration
Migration 0088 remains authoritative for Change Set lifecycle storage. Migration 0114 adds bounded `ai_apply_attempt_id` destination provenance on Term/TermWeek rows so ambiguous outcomes can be reconciled to the exact apply attempt without attributing an independent writer to AI. V2 metadata lives inside immutable `plan_json`, `validation_json` and `preview_json`; bound snapshot evidence is persisted in `plan_json` so apply can verify the exact reviewed state inside the mutation transaction. `schema_version='v1'` remains the storage-envelope version for backward compatibility. Existing v1 rows remain readable/applicable/reconcilable. Any future incompatible storage shape requires a separate migration and handoff.

## Access and trust boundary
- Internal `AiDataProposalControlPlane`: snapshot + proposal submit only; never approve/apply.
- Founder snapshot/proposal facade is reached only after existing FounderControlPlane principal resolution and active GLOBAL Founder-role check.
- Existing approve/reject/reconcile actions remain Founder-only.
- Public fetch does not expose Founder management routes or raw proposal/apply authority.
- Founder browser/CDP/session is execution transport, not transferable model authority or a credential source.
- UI visibility is never authorization.

## Lifecycle and time
Existing Change Set lifecycle is unchanged: PENDING_APPROVAL → APPLYING → APPLIED; PENDING_APPROVAL → REJECTED; ambiguous apply → OUTCOME_UNKNOWN; reconciliation may prove APPLIED or zero effect and return to approval. Snapshot `capturedAt` is evidence only; freshness is determined by deterministic current-state hash and capability versions. Persisted instants remain UTC ISO.

## Mutation safety, idempotency, and concurrency
- Proposal remains zero-write to destination domain data.
- Request fingerprint + idempotency key dedupe remain authoritative.
- Founder approval binds to exact current plan hash.
- Bound snapshot/capability truth is revalidated at submission and before the approval claim, then rechecked atomically inside the same D1 batch using the immutable snapshot evidence. A snapshot guard token gates every destination statement and terminal APPLIED CAS; guard miss performs zero AI destination writes and safely returns the proposal to approval.
- Snapshot-bound V2 plans require scope coverage for every operation: Term create requires its Center parent; Term display-name update accepts direct Term or authoritative Center coverage and binds `expectedUpdatedAt`; TermWeek create requires its Term/Center parent (including local Term references); TermWeek update accepts direct TermWeek or authoritative Term/Center parent coverage and reuses Operating Cycle date/rhythm/uniqueness/overlap invariants.
- Destination statements remain fenced by Change Set id + apply attempt + plan hash.
- Final APPLIED CAS requires observable exact target state for every operation.
- Exact replay returns the canonical prior outcome without duplicate side effects.
- Blind retry after ambiguous transport/runtime outcome is forbidden; reconcile first.

## Audit and provenance
Persist proposal purpose/source, snapshot state hash/scope/capability versions, normalized immutable operations, validation including exact before/after evidence where applicable, exact Founder actor/time, apply attempt, affected logical resource/record identities, and receipt/rejection/reconciliation evidence. The terminal apply receipt retains the exact diff so conversational history can be inspected after the fact. Do not persist secrets or reusable authentication material.

## Policy and configuration implications
INVARIANT: AI may snapshot/plan/submit but cannot self-approve; only registered code-owned capabilities are executable; stale snapshot/capability/current-state evidence fails closed; no blind retry. POLICY: none. OPERATIONAL_DECISION: Founder approves/rejects one exact Change Set. DEPLOYMENT_CONFIG: service binding may grant snapshot/submit only and must never grant Founder mutation authority.

## Team Surface Decision
surface: BO
primary_device: DESKTOP
bo.sidebar_group: System
bo.subnavigation: AI Data Inbox
bo.primary_layout: shared Data Grid + side detail
shared.permission_context: existing FounderControlPlane GLOBAL founder role
founder_layout_review: optional PAP-410 inspection/history/recovery surface; V2 conversation path does not require navigation into Team/BO and authority remains in Core

## Errors and observability
Use canonical platform validation/conflict/not-found/database-unavailable errors. Stale snapshot, capability drift, stale TermWeek concurrency and unsupported operation are explicit fail-closed conflicts/validation errors. Persist OUTCOME_UNKNOWN/reconciliation evidence for ambiguous effects rather than infer success from transport. Do not log secrets.

## Required tests
- bounded snapshot is read-only, scoped and contains current registered capability descriptors;
- stable selected truth yields the same state hash and relevant drift invalidates it;
- proposal causes zero destination writes before approval;
- v1 create-only proposal/apply/replay/reject/reconcile behavior remains intact;
- sanctioned Founder snapshot/proposal transport works while public Founder routes remain unavailable;
- unsupported resources/operations and generic destructive primitives fail closed;
- TermWeek update requires exact current row concurrency token and domain constraints;
- validation exposes decisionable before/after evidence for update;
- exact Founder apply changes the row once and exact replay is idempotent;
- stale snapshot/current state prevents submit/apply as applicable;
- reverse-update restores the disposable TermWeek fixture;
- ambiguous/partial effects remain reconcilable and cannot blind-retry;
- Team Inbox preserves PAP-410 request/selection/action freshness protections and renders V2 evidence.

## Validation commands
Core: focused AI Data + Founder auth/transport Vitest; `npm run typecheck`; `npm run lint`; `npm run verify:feature-contracts`; `npm run verify:migrations:portable`; applicable full repo tests/build gates.
Team: focused AI Data lifecycle/grid/component Playwright; `npm run lint`; `npm run typecheck`; `npm test`; `npm run build`.

## Release risk classification
Class C. This changes Founder mutation authority plumbing and Production-data mutation paths and adds sanctioned snapshot/proposal transport. Exactly one applicable independent PRE-MAIN audit is required for each immutable candidate before merge.

## Rollout and rollback safety
V2 is additive to migration 0088 and preserves old rows. Rollback of source after applied V2 operations never implies deleting domain data. Disposable V2 E2E update fixtures are restored by an explicit reverse-update Change Set. Any uncertain effect must be reconciled before rollback/retry decisions. Production deployment remains owned by governed MERGER/SHIPPER flow, not DEV.

## Implementation stop conditions
Stop if implementation would require raw SQL/table selection, bypass Founder principal/role verification, grant AI apply authority, permit unsupported generic CRUD, weaken exact plan hash or idempotency, silently accept stale snapshot/capability truth, or cannot reconcile an ambiguous side effect from canonical observable state.

## Definition of Done
Core and Team candidates are source-complete, locally proven, exact-head CI-clean and independently audited; Jira children reach canonical merger handoff. Final host/feature Done additionally requires governed merge/release and PAP-167/PAP-168 Production verification, which are outside DEV authority.

## Independent audit
Required before merge. Review must explicitly sweep authority separation, snapshot scoping/freshness, capability-registry escape paths, update concurrency/domain invariants, exact-target finalization, reconcile/replay behavior, v1 backward compatibility, Founder transport/public boundary and Team stale-selection/action lifecycle.
