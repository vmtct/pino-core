---
title: AI Data Change-Set Control Plane Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: ai-data-change-set-control-plane
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved AI Data Change-Set Control Plane spec
parent_spec: docs/features/approved/ai-data-change-set-control-plane.md
---

# AI Data Change-Set Control Plane Runtime Handoff v1

## Purpose
Authorize the first governed slice: internal GPT proposal submission, create-only Term/TermWeek resource adapters, Founder review/apply/reject/reconcile, durable receipts, and BO AI Data Inbox.

## Scope
- D1 ai_change_sets persistence and lifecycle guards.
- Internal submit-only AiDataProposalControlPlane.
- FounderControlPlane list/get/approve/reject/reconcile routes.
- Resource adapters for operating_term and operating_term_week.
- BO System -> AI Data Inbox review surface.
- Exact-hash approval, idempotency, transactional apply, uncertainty reconciliation.

## Non-goals
No arbitrary SQL, UPDATE, DELETE, generic importer, additional resource adapters, public proposal endpoint, autonomous approval, or Production deployment in this implementation chat.

## Dependencies and prerequisites
- tos-access-control: canonical Founder identity/role verification.
- existing Operating Cycle domain/database constraints for Terms and TermWeeks.
- existing Team BO shell and Founder facade.

## Module and ownership boundary
Core owns Change Set lifecycle and mutation authority. Operating Cycle remains owner of Term/TermWeek semantics. Team OS is presentation only and calls the existing Founder facade. GPT caller receives proposal-submit capability only.

## Canonical model and contracts
AiDataProposalInput has purpose, idempotencyKey, and operations. Each operation is create-only, uses a registered logical resource and stable local ref, and carries typed data. Normalization allocates UUIDv7 target IDs and resolves $ref dependencies before storage.

## Persistence and migration
Migration 0088_ai_data_change_sets.sql creates Change Set storage, unique idempotency key, immutable plan trigger, legal status transitions, terminal guards, and status/submission index. Destination inserts and terminal APPLIED receipt share a single D1 batch.

## Access and trust boundary
Proposal entrypoint is internal-only and cannot approve. Founder actions use existing FounderControlPlane after principal resolution and GLOBAL active Founder-role check. BO UI is not authorization.

## Lifecycle and time
Use the lifecycle in the parent spec. UTC ISO timestamps only.

## Mutation safety, idempotency, and concurrency
Use exact request-fingerprint dedupe, exact plan-hash approval, compare-and-set approval claim, current-state revalidation, D1 batch apply, and reconcile-before-retry.

## Audit and provenance
Change Set rows preserve proposal, validation, Founder identity, apply attempt, receipt/rejection/reconcile evidence. Applied/rejected rows are terminal.

## Policy and configuration implications
No business policy. Granting an internal service binding to submit proposals is deployment configuration and must not grant Founder apply authority.

## Team Surface Decision
surface: BO
primary_device: DESKTOP
bo.sidebar_group: System
bo.subnavigation: AI Data Inbox
bo.primary_layout: SPLIT_VIEW
shared.permission_context: existing FounderControlPlane GLOBAL founder role
founder_layout_review: APPROVED

Founder approved this BO review/button workflow on 2026-09-23.

## Errors and observability
Use canonical platform validation/conflict/not-found/database errors. Persist uncertainty as OUTCOME_UNKNOWN and never infer success/failure from transport alone.

## Required tests
- proposal has zero destination side effect before approval;
- exact-hash approval applies Term + TermWeeks;
- exact retries dedupe and drift conflicts;
- rejected proposal cannot apply;
- unsupported/destructive operation denied;
- no-write reconcile returns pending without replay;
- fully-present reconcile becomes applied without replay;
- BO binds approval to exact plan hash and uses Founder facade;
- full repo type/test/build/lint as applicable.

## Validation commands
Core: npm run typecheck; focused Vitest; npm run lint; npm run verify:migrations:portable; npm run verify:feature-contracts.
Team: npm run lint; npm run typecheck; npm test; npm run build.

## Release risk classification
Class C. Signals: new D1 migration, Founder authority boundary, internal cross-runtime service entrypoint, Production-data mutation. Requires independent review and applicable staging/live verification before Production.

## Rollout and rollback safety
Migration must land before runtime use. v1 is additive. No Production deploy is authorized by this handoff. Rollback after applied Change Sets does not delete business data; domain records remain canonical history and require domain-owned correction.

## Implementation stop conditions
Stop if Founder role enforcement is bypassed, a public apply endpoint is required, a new resource needs semantics not defined by its owner, or exact outcome cannot be reconciled after a side effect.

## Definition of Done
Core + Team candidates are CI-clean, BO surface matches approved placement, mutation invariants are tested, exact candidates receive the required independent review, and deployment/Production evidence is owned by RC.

## Independent audit
Required before merge because this slice changes a Founder authority boundary and Production-data mutation path.
