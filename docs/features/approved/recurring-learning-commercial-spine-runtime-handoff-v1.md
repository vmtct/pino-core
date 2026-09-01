---
title: Recurring Learning Commercial Spine Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: recurring-learning-commercial-spine
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Recurring Learning Commercial Spine
parent_spec: docs/features/approved/recurring-learning-commercial-spine.md
---

# Recurring Learning Commercial Spine Runtime Handoff v1

## Purpose

Authorize Slice B implementation of canonical Student/Guardian/House Membership, Subscription, Service Unit, Enrollment, Pause, renewal/change/Grace, and Specialty Entitlement after Slice A delivery contracts are locally integrated.

## Scope

Implement the parent spec and shared readiness plan exactly for the House commercial spine: DOB precision, `HOUSE_PATH` qualifying Attendance Membership promotion contract, commercial persistence, derived placement/balance/completion, bounded transitions, effective placement, flexible-studio interval fields, and Specialty grant history. Separately approved non-House discovery Student/Guardian promotion must not call this House Membership command.

## Non-goals

No payments/invoices/refunds, time-only extension, generic entitlement/currency, cross-Path carry, regular Premium Booking, detailed Specialty delivery/accounting, UI, remote migration, D1 mutation, deployment, or legacy semantic backfill.

## Dependencies and prerequisites

Slice A `delivery-occurrence-capacity` contracts must be locally integrated. Consume `member-authentication`, `center-identity`, `policy-center`, `tos-access-control`, Catalog/Path, Attendance promotion evidence, and Occurrence Resolver through application/domain ports. Never query their adapters directly.

## Module and ownership boundary

Identity/membership owns Student, Guardian relationship, and House Membership. Commercial owns Subscription, Pause, Service Unit movement, Enrollment, and Specialty Entitlement. Delivery owns Running Class/Session/capacity; Catalog owns Path/Specialty; Access and Policy remain platform owners.

## Canonical model and contracts

Required persistence follows the shared matrix and includes:

- Student DOB tuple with CHECK constraints for valid month/day/precision; `UNKNOWN` requires a null year/month/day, `YEAR_ONLY` requires a known year and null month/day, `YEAR_MONTH` requires a valid month and null day, and `FULL_DATE` requires a valid month/day;
- `house_memberships(id, student_id UNIQUE, joined_at, source_attendance_id UNIQUE, source_registration_id nullable, created_at)`;
- Subscription lifecycle `DRAFT | ACTIVE | COMPLETED | SUPERSEDED | CANCELLED`, optimistic `version`, Path/Student, weekly commitment, service start, lineage/transition kind, actual completion, commercial reference, and no authoritative service end;
- append-only movement `PURCHASED | CARRY_IN | SERVICE_GRANT | CONSUME`, signed quantity/source/provenance, unique source constraints;
- effective-dated Pause and Enrollment, one Subscription/Running Class per Enrollment, lineage, and flexible-studio planned interval;
- Specialty Family/Module reference and entitlement grant/revoke history.

Commands: promote qualifying learner/membership; activate/cancel/complete Subscription; pause/resume; grant service units; renew; upgrade/downgrade; place/end/transfer Enrollment; authorize/settle Grace; grant/revoke Specialty Entitlement; enrich DOB precision.

Queries/projections: Student/Guardian membership, Subscription detail/list, derived balance/available balance, placement state, projected/actual completion, active Pause, Enrollments/placement intervals, Specialty rights. All return canonical IDs and explicit derived-state reasons.

## Persistence and migration

Implemented in Slice B after Slice A reset/catalog schema. Use UUIDv7 IDs, relational constraints/indexes, append-only movement/achievement-style correction, and no legacy compatibility tables. Uniqueness must enforce double-consumption and duplicate carry-in prevention. A SUPERSEDED predecessor may retain historical ledger balance but exposes available balance zero.

## Access and trust boundary

- Parent/member: authenticated Parent + active Guardian relationship; no Staff permission.
- Staff BO reads: `team.bo.access` plus `membership.subscription.view` and scope/context.
- Staff BO writes: `team.bo.access` plus `membership.subscription.manage`; correction/grant requires reason.
- Learner reads: `student.profile.view` where staff context requires them.
- Policy mutation: `team.bo.access` plus `learning.policy.manage @ GLOBAL`.

Caller IDs never prove ownership. Product depth is not a User/Student status.

## Lifecycle and time

Only approved Subscription states are stored. Pause and derived placement remain separate. Enrollment uses `[effective_from, effective_until_exclusive)` in Center-local recurrence context; record timestamps are UTC instants. Early renewal does not supersede early. Upgrade/downgrade does. Student DOB may enrich `UNKNOWN -> YEAR_ONLY | YEAR_MONTH | FULL_DATE`, `YEAR_ONLY -> YEAR_MONTH | FULL_DATE`, or `YEAR_MONTH -> FULL_DATE` with provenance; known year/month facts remain immutable and precision never downgrades.

Running Class schedule identity is stable once any Enrollment has referenced it: `center_id`, `path_program_id`, `learning_space_id`, `weekday_iso`, local window, and topology then become immutable, including after Enrollment history ends. Structural change creates a new Running Class and moves each affected placement through Schedule Transfer. Flexible Enrollment stores its resolved entry and duration, so later default-duration changes affect only new placements. Optimal capacities remain mutable warnings. A restrictive Running Class or Learning Space hard-capacity change must be rejected unless all current/future persisted recurring demand remains within the new hard limit using the same interval, shared-room, and renewal-continuity semantics as admission. A Running Class cannot become non-operational while current/future Enrollments reserve it. V1 adds neither Running Class effective dating/version tables nor bulk Enrollment migration.

## Mutation safety, idempotency, and concurrency

Use finite D1 `batch()` boundaries from the shared plan. Activation atomically creates `PURCHASED`; upgrade/change atomically supersedes, carries available units once, purchases new units, and cuts over placement; transfer acquires destination before ending source. Commitment and interval capacity validate inside the protected boundary. Every retriable external command uses generic receipt uniqueness by scope/idempotency hash plus normalized request hash. Domain unique indexes—not generic subject uniqueness—protect one-time effects.

## Audit and provenance

Stable event families: `HOUSE_MEMBERSHIP_JOINED`, `STUDENT_DOB_ENRICHED`, `SUBSCRIPTION_ACTIVATED|COMPLETED|SUPERSEDED|CANCELLED`, `SUBSCRIPTION_PAUSED|RESUMED`, `SERVICE_UNIT_MOVEMENT_APPENDED`, `ENROLLMENT_PLACED|TRANSFERRED|ENDED`, `RENEWAL_GRACE_AUTHORIZED|SETTLED`, `SPECIALTY_ENTITLEMENT_GRANTED|REVOKED`. Required audit commits with state/movement and records actor/system, targets, reason/source, effective/record time, policy version, prior/result references, request/correlation ID.

## Policy and configuration implications

Implement typed resolution of `membership.renewal_grace.v1` exactly as specified in the shared plan. No generic DSL or unapproved Pause/grant/package policy is introduced. Placement and grant are operational decisions; D1 bindings are deployment config.

## Team Surface Decision

```yaml
surface: BO
primary_device: DESKTOP
tos:
  app_family: NONE
  entry_context: none in this Core slice
  footer_items: []
  theme: none
  primary_action: none
  capture_requirements: []
bo:
  sidebar_group: Learning
  subnavigation: Membership and Placement
  primary_layout: SPLIT_VIEW
shared:
  permission_context: membership.subscription.view/manage plus canonical scope
  cross_domain_links: Student, Path, Running Class, Session
founder_layout_review: PENDING
```

This handoff authorizes Core runtime only, not Team OS navigation/UI. A UI task must inherit or obtain layout approval.

## Errors and observability

Use shared codes including `MEMBERSHIP_SUBSCRIPTION_INVALID_STATE`, `MEMBERSHIP_SUBSCRIPTION_UNITS_EXHAUSTED`, `MEMBERSHIP_SUBSCRIPTION_PLACEMENT_PENDING`, `MEMBERSHIP_ENROLLMENT_COMMITMENT_EXCEEDED`, and `MEMBERSHIP_RENEWAL_GRACE_EXHAUSTED`. Log correlation and stable IDs, redact child/guardian/commercial details, and never fabricate balance/placement on dependency failure.

## Required tests

Cover DOB precision/promotion/enrichment; membership uniqueness; lifecycle table; positive purchase/carry/grant and `CONSUME=-1`; no carry-out/cross-Path carry; balance/superseded availability; activation/change/renewal retry; double consume/carry races; commitment/placement/flexible intervals; future enrollment; pause seat preservation; transfer acquisition order; grace bounds; Specialty grant/revoke; permission/scope/guardian denies; policy version provenance; atomic audit/receipt; fresh migration and rebase preservation.

## Validation commands

Run full `npm run verify`, fresh isolated migrations, feature-contract validation, and slice-specific concurrency/integration tests. Never run remote D1 or deployment commands under this handoff alone.

## Rollout and rollback safety

Follow Slice B after verified Slice A. No traffic cutover until schema, catalog, occurrence/capacity dependencies, preserved-platform checks, and independent audit pass. Pre-production rollback is branch/database reset; destructive production rollback requires the separately approved backup/restore plan.

## Implementation stop conditions

Stop if exact target D1 differs from reviewed destructive assumptions; Slice A contracts are unavailable; implementation needs service end/time-only extension, cross-Path carry, regular Booking, generic entitlement, new policy payload, or non-atomic multi-database work; or permission/surface metadata cannot be registered canonically.

## Definition of Done

Slice B schema/modules/contracts/tests are locally integrated with exact spec semantics, no legacy runtime dependency, no unresolved P0/P1 drift, no runtime status inflation beyond actual evidence, and all verification gates pass.

## Independent audit

A fresh reviewer compares ADRs/spec/shared plan/handoff against exact schema, source, permissions, policy adapters, and tests before merge or any environment mutation.
