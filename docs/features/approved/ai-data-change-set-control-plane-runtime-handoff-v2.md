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
- Core-owned mutation capability registry while destination domains retain semantic ownership.
- Preserve `operating_term.create` and `operating_term_week.create`.
- Add explicit `operating_term_week.update` bound to current `expectedUpdatedAt` and Operating Cycle invariants.
- PAP-601 proves the shared logical-resource command envelope `update(resourceType, id, patch)` through exactly one currently supported update descriptor: `operating_term` with a patch containing only `displayName`. The descriptor maps that UI-owned field to domain-owned `display_name`, requires `expectedUpdatedAt` from the current snapshot, and dispatches through the domain adapter `operating_term.update_display_name(termId, expectedUpdatedAt, displayName)`. This is a shared command shape, not a generic CRUD engine: unsupported resource types and fields fail closed, and it cannot alter Center, code, start/end dates, or TermWeek topology.
- Internal AI binding exposes snapshot + submit only.
- FounderControlPlane exposes sanctioned snapshot/proposal facade plus existing list/get/approve/reject/reconcile authority.
- Change Sets may bind snapshot hash/scope, capability versions, and canonical snapshot evidence inside immutable `plan_json` with no v1 storage break. Snapshot-bound V2 plans must prove scope coverage for every create/update target or parent before proposal acceptance.
- ChatGPT conversation is the primary Founder surface. Existing BO AI Data Inbox is optional inspection/history/recovery and fallback review presentation under PAP-492; it is not required for the conversational happy path.

## Non-goals
No raw SQL, caller-selected table, DDL, unrestricted UPDATE/DELETE, generic CRUD engine, autonomous approval, reusable Founder credentials, domain-semantic ownership in AI, or per-domain bulk UI. The shared logical-resource command envelope is `update(resourceType, id, patch)`; resource descriptors and validators�not callers or the model�define each supported resource, writable patch fields, concurrency token, and domain adapter. PAP-601 enables only the `operating_term` `displayName` patch through that envelope; all other updates remain unsupported until separately authorized and described.

## Dependencies and prerequisites
- `tos-access-control`: canonical active GLOBAL Founder identity and role verification.
- `operating-cycle-foundation`: authoritative Term/TermWeek identity, update semantics, constraints and concurrency token.
- Existing migration 0088 `ai_change_sets` lifecycle/immutability storage.
- Existing Founder facade and BO AI Data Inbox.

## Module and ownership boundary
Core `src/modules/ai-data` owns snapshot composition, capability registry, Change Set lifecycle, freshness validation, execution fences, receipts and reconciliation. Operating Cycle remains owner of Term/TermWeek semantics. Team OS remains presentation only. AI/GPT owns probabilistic planning only and receives no Founder apply authority.

## Canonical model and contracts
`AiDataSnapshot` contains bounded canonical data, capability descriptors/versions and `stateHash`. `AiDataProposalInput` remains purpose + idempotency key + operations and may additionally bind a snapshot. Registered operations are versioned code-owned capabilities. V2 proof capabilities are Term create, TermWeek create, TermWeek update, and the PAP-601 bounded Term display-name update. Stored plan hash covers the normalized plan including snapshot/capability binding.

## Persistence and migration
Migration 0088 remains authoritative for Change Set lifecycle storage. Migration 0114 adds exact AI apply-attempt provenance to `terms` and `term_weeks` so reconciliation can distinguish this attempt from an independent writer. V2 metadata lives inside immutable `plan_json`, `validation_json` and `preview_json`; bound snapshot evidence is persisted in `plan_json` so apply can verify the exact reviewed state inside the mutation transaction. `schema_version='v1'` remains the storage-envelope version for backward compatibility. Existing v1 rows remain readable/applicable/reconcilable. Historical pre-V2 create-only plans that have no capability identity and whose writes predate migration 0114 retain v1 exact-target reconciliation on their deterministic record IDs even though destination provenance is NULL; V2/update plans always require exact attempt provenance. Any future incompatible storage shape requires a separate migration and handoff.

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
- Snapshot-bound V2 plans require scope coverage for every operation: Term create requires its Center parent; Term display-name update accepts direct Term or authoritative Center parent coverage and binds `expectedUpdatedAt`; TermWeek create requires its Term/Center parent (including local Term references); and TermWeek update accepts direct TermWeek or authoritative Term/Center parent coverage. TermWeek update additionally reuses Operating Cycle date/rhythm/uniqueness/overlap invariants.
- The shared `update(resourceType, id, patch)` dispatcher resolves a code-owned descriptor before parsing/applying a patch. For PAP-601, only `{ resourceType: "operating_term", id: termId, patch: { displayName: newName }, expectedUpdatedAt }` is admitted; unknown resource types, extra fields, missing/stale concurrency tokens, and attempts to change Center, code, dates, or TermWeek topology fail closed. The descriptor maps `displayName` to domain-owned `display_name` and invokes the narrow domain adapter, which changes exactly `display_name` plus mutation provenance/timestamp; Center, code, dates, and all TermWeek rows remain unchanged.
- Destination statements remain fenced by Change Set id + apply attempt + plan hash.
- Final APPLIED CAS requires observable exact target state for every operation.
- Exact replay returns the canonical prior outcome without duplicate side effects.
- Blind retry after ambiguous transport/runtime outcome is forbidden; reconcile first.

## Audit and provenance
Persist proposal purpose/source, snapshot state hash/scope/capability versions, normalized immutable operations, validation including before/after evidence where applicable, exact Founder actor/time, apply attempt, affected logical resource/record identities, receipt/rejection and reconciliation evidence. Do not persist secrets or reusable authentication material.

The shared `audit_events` foundation is the canonical privileged-audit stream; Change Set receipts and destination provenance remain complementary execution/history evidence and do not replace it. Stable V2 audit action types are:

- `ai_data.operating_term.created` — subject `operating_term`, target Term id;
- `ai_data.operating_term_week.created` — subject `operating_term_week`, target TermWeek id;
- `ai_data.operating_term.display_name_updated` — subject `operating_term`, target Term id;
- `ai_data.operating_term_week.updated` — subject `operating_term_week`, target TermWeek id;
- `ai_data.change_set.applied` — subject `ai_change_set`, target Change Set id, summarizing the exact terminal apply.

Every event records the current Founder actor, request/correlation identity, Change Set id, exact plan hash, apply-attempt id, logical capability id/version, target record identity, timestamp, and outcome. Update events also record decisionable bounded before/after fields; create events record the created logical identity and bounded canonical fields. `ai_data.change_set.applied` records operation count and target identities but must not duplicate secrets or unrestricted payloads.

For a successful Founder Apply, destination state mutation, per-operation required audit event(s), terminal Change Set APPLIED CAS/receipt, and `ai_data.change_set.applied` must commit in the same D1 atomic batch. If any required audit insert/guard cannot commit, the state mutation must not become terminally APPLIED. Reconciliation of an uncertain attempt may append/repair terminal audit evidence only when canonical target state and provenance prove that exact attempt; it must never fabricate success from transport alone. Historical pre-V2 create-only compatibility does not retroactively require audit rows that could not have existed before this contract.

## Policy and configuration implications
INVARIANT: AI may snapshot/plan/submit but cannot self-approve; only registered code-owned capabilities are executable; stale snapshot/capability/current-state evidence fails closed; no blind retry. POLICY: none. OPERATIONAL_DECISION: Founder approves/rejects one exact Change Set. DEPLOYMENT_CONFIG: service binding may grant snapshot/submit only and must never grant Founder mutation authority.

## Team Surface Decision
surface: BO
primary_device: DESKTOP
bo.sidebar_group: System
bo.subnavigation: AI Data Inbox
bo.primary_layout: shared Data Grid + side detail
shared.permission_context: existing FounderControlPlane GLOBAL founder role
founder_layout_review: existing PAP-410 language retained; V2 adds snapshot/capability/diff evidence without moving authority into Team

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
- Term display-name update accepts only the bounded display-name command, preserves Center/code/date/TermWeek physics, exposes exact before/after diff, and supports conversation-native proposal/Apply/reread without Inbox navigation;
- validation exposes decisionable before/after evidence for update;
- exact Founder apply changes the row once and exact replay is idempotent;
- stale snapshot/current state prevents submit/apply as applicable;
- reverse-update restores the disposable TermWeek fixture;
- historical pre-V2 create-only uncertain attempts with exact deterministic target rows and no provenance still reconcile to APPLIED, while V2/update attempts require exact attempt provenance;
- ambiguous/partial effects remain reconcilable and cannot blind-retry;
- successful V2 Founder Apply writes the required stable audit event(s) atomically with destination mutation and terminal APPLIED receipt; audit insert failure prevents terminal success;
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
