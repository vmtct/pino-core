---
title: BO School Student Companion Actions F4a Runtime Handoff v5
document_type: IMPLEMENTATION_HANDOFF
feature_id: bo-operational-read-plane
feature_code: PLT-BO
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to approved PLT-BO F0/F1/F2/F3 and F4a Companion Feed increment
parent_spec: docs/features/approved/bo-operational-read-plane.md
supplement: docs/features/approved/bo-operational-read-plane-school-student-companion-actions-f4a.md
---

# BO School Student Companion Actions F4a Runtime Handoff v5

## Purpose

Authorize one bounded routine Companion mutation inside selected Student detail: canonical Feed. F4a reuses Pinoria-owned business rules, transaction, audit and replay semantics rather than recreating them in PLT-BO.

## Scope

- Core adds `POST students/:studentProfileId/pinoria/companions/:companionId/feed` to the private BO control plane.
- Core derives Center context from exactly one OPEN Student Visit; Team does not submit Center.
- Core requires BO surface, `student.profile.view` and `pinoria.companion.feed` at that Center.
- F3 GET extends its projection with Visit context, caller Feed authorization and contextual Feed availability.
- Team allowlists only this exact Feed POST, requires `Idempotency-Key`, and renders confirmation/retry UX inside Student Pinoria.

## Non-goals

No schema, migration, new permission, role, manual Fruit/Sigil correction, Egg grant, Hatch, Ritual, Evolve, Retire, restore/reconcile, catalog authoring, Wish/Wardrobe/TV mutation, deployment or direct Team persistence.

Existing diary-backed Fruit grant and Water Sigil award endpoints are not administrative correction authority and must not be surfaced by F4a.

## Access and trust boundary

Read requires BO entitlement plus `student.profile.view`. Feed additionally requires `pinoria.companion.feed` resolved against the Center of the unique OPEN Visit. GET may project `NOT_AUTHORIZED` for UX, but POST must authorize independently immediately before command execution.

Client-supplied Center, Fruit balance, readiness state, feed count or permission claims are not accepted as mutation authority.

## Module boundary

- PLT-BO owns Student composition, private route adaptation and operator presentation.
- Participation owns canonical Student Visit state.
- `PNR-COMP-READY` owns Fruit wallet, Companion progression, readiness and Feed mutation semantics.
- Access Control owns BO surface and permission evaluation.
- Team owns no Companion persistence and may not infer a new business transition.

## Persistence and migration

NOT_APPLICABLE. F4a reuses existing Student Visit, Pinoria wallet/progression/feed-event, audit and command-receipt tables. No table, index, trigger, seed or migration is authorized.

## Errors and operational failure

Zero OPEN Visits returns canonical Feed-unavailable conflict. More than one OPEN Visit also fails closed and instructs attendance reconciliation. Missing Student or Companion uses canonical not-found/conflict behavior. Missing Feed permission returns 403. Insufficient Fruit, Ritual-ready state, feed limit and undefined next level remain Pinoria domain failures.
Team must show disabled reasons and preserve the same replay key when the outcome is uncertain. A successful response clears the retry key and triggers a fresh canonical GET.

## Required tests

- Core: successful Feed consumes one Fruit, advances only selected Companion, writes canonical audit and replays identically.
- Core: missing `pinoria.companion.feed` returns 403.
- Core: no OPEN Visit and multiple OPEN Visits return conflict before mutation.
- Core: GET projects `NOT_AUTHORIZED` for a read-only viewer and available Feed for an authorized operator.
- Team: exact Feed path is allowlisted while Ritual/Fruit-grant alternatives remain blocked.
- Team: `Idempotency-Key` is mandatory and retained across uncertain retry.
- Team: Student Pinoria is actually mounted in Student detail and exposes no correction/lifecycle commands.
- Browser: confirmation sheet and disabled reasons fit desktop and 390px without horizontal overflow.

## Validation commands

Core: focused F3/F4a Vitest, `npm run typecheck`, `npm run features:index`, `npm run verify:feature-contracts`, then full `npm test` when host memory permits.

Team: focused Student/Pinoria tests, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, then browser smoke at desktop and 390px.

## Definition of Done

F4a spec and v5 handoff are governance-valid; exact Core and Team candidates pass required checks; Feed works only through canonical Pinoria command and exact BO allowlist; capability UX is permission-aware; no correction/lifecycle mutation is introduced; independent PRE-MAIN review has no unresolved P0/P1; no production mutation occurred.

## Dependencies and prerequisites

F2 Student 360 and F3 Pinoria read composition remain parent surfaces. Existing `PLT-ACCESS`, Participation OPEN Visit and `PNR-COMP-READY` Feed contracts must remain available and unchanged in authority.

## Lifecycle and time

F4a introduces no new lifecycle. Feed operates only on an existing ACTIVE Companion in canonical GROWING state while the Student has one OPEN Visit. Stored timestamps remain canonical instants; Team display uses `Asia/Ho_Chi_Minh` only for presentation.

## Mutation safety, idempotency, and concurrency

The Team facade requires `Idempotency-Key`. Core converts it into existing replay evidence and delegates to the canonical Feed service. The existing atomic writer serializes Fruit decrement, feed event, progression update, audit and receipt. Concurrent or retried requests may not overspend Fruit or double-increment progression.

The UI preview is non-authoritative. Core rechecks ownership, Visit, permission, balance, level, feed limit and progression state at command time.

## Audit and provenance

Feed keeps the canonical `PINORIA_COMPANION_FRUIT_FED` audit event and command receipt. F4a adds no BO-specific shadow ledger or duplicate domain event. Provenance is the approved F4a spec, exact Core/Team SHAs, CI evidence and later independent PRE-MAIN review.

## Policy and configuration implications

`INVARIANT`: PLT-BO may invoke an approved Pinoria command but may not redefine Companion progression or economy semantics.

`POLICY`: NOT_APPLICABLE. Feed thresholds and readiness remain canonical Pinoria rules.

`DEPLOYMENT_CONFIG`: unchanged. Existing BO host, Access application and private Core binding are reused.

## Rollout and rollback

No migration/data compatibility window exists. Rollback is exact source rollback of F4a Core/Team deltas. Merge remains distinct from staging or production promotion.

## Stop conditions

Stop if implementation needs a wildcard Pinoria write route, client-selected Center, direct Companion/wallet SQL from Team, permission widening, manual Fruit/Sigil correction without new approved authority, lifecycle mutation, weakened OPEN Visit validation, mock production truth or a duplicate audit/economy model.

## Independent audit

A fresh reviewer must bind exact F4a Core and Team heads and verify the Feed route is the only new Pinoria mutation, Center derives from one OPEN Visit, read-only users receive no enabled capability, POST independently authorizes, replay/audit semantics remain canonical, no correction/lifecycle path leaked into Team, required validations are green, and no unresolved P0/P1 exists.

## Rollout and rollback safety

F4a has no migration and no backfill. Promotion requires separate current Jira release Job + PAP-185/applicable Directive authority. Rollback removes only the bounded BO adapter, capability projection and Team Feed UI; existing Pinoria Feed authority remains intact for its original surfaces.

## Implementation stop conditions

Stop implementation if exact Feed delegation cannot be preserved, if canonical Pinoria Feed semantics must be modified merely to satisfy BO presentation, if attendance ambiguity would be silently resolved, if replay cannot be retained end-to-end, or if any new administrative correction authority is required without a separately approved contract.
