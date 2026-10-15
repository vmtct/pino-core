---
title: BO School Student Pinoria F3 Runtime Handoff v4
document_type: IMPLEMENTATION_HANDOFF
feature_id: bo-operational-read-plane
feature_code: PLT-BO
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to approved PLT-BO F0/F1/F2 and F3 Student Pinoria increment
parent_spec: docs/features/approved/bo-operational-read-plane.md
supplement: docs/features/approved/bo-operational-read-plane-school-student-pinoria-f3.md
---

# BO School Student Pinoria F3 Runtime Handoff v4

## Purpose

Authorize a bounded read-only Pinoria readiness composition inside the existing selected Student detail. F3 does not transfer Pinoria mutation, catalog, economy, Ritual or readiness-policy authority into PLT-BO.

## Scope

- Core adds `GET students/:studentProfileId/pinoria` to the existing private BO control plane.
- Core projects Fruit balance, Water Sigil summary and ACTIVE Companion Species/progression readiness only.
- Team allowlists that GET, adds typed BO client/model support and renders one selected-Student Pinoria card.
- Student switching must discard stale asynchronous results.
- No new BO destination or sidebar group is introduced.

## Non-goals

No schema, migration, new permission, role, business policy, Egg grant, Species authoring, Fruit grant, Water Sigil award, Companion feed, Ritual mutation, readiness-threshold edit, Wish/Wardrobe/TV projection, deployment or production mutation.

## Access and trust boundary

The normal BO surface gate remains mandatory. The F3 read additionally requires `student.profile.view`. That permission authorizes only the bounded Student-detail projection; no Pinoria mutation permission is implied, synthesized or widened.

## Module boundary

- PLT-BO owns BO composition and private transport adaptation.
- Student existence remains canonical Student Profile truth.
- The Pinoria module owns the read service over canonical Pinoria tables.
- `PNR-COMP-READY` remains authority for Fruit, Water Sigil and Companion readiness semantics.
- Reconstructed `PNR-COMP` management evidence is not authority for new mutations.

## Persistence and migration

NOT_APPLICABLE. F3 reads existing canonical tables only. No table, index, trigger, seed or migration is authorized.

## Errors and operational failure

Unknown Students return the canonical not-found response. Missing `student.profile.view` fails closed. Zero Fruit, absent Water Sigil and zero ACTIVE Companions are successful empty states, not errors. Team must show loading, error and empty states without mock fallback.

## Required tests

- Core projection test with Fruit and one ACTIVE Companion.
- Retired Companion is excluded.
- Missing Student returns 404 and missing read authority returns 403.
- Team facade allowlists only the GET path.
- Team presentation contains no Pinoria mutation API invocation.
- Student-selection change cannot commit a stale prior response.

## Validation commands

Core: `npm run typecheck`, focused F3 Vitest, `npm run features:index`, `npm run verify:feature-contracts`, then full `npm test`.

Team: focused F3 presentation/facade tests, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, plus browser smoke at desktop and 390px.

## Definition of Done

F3 spec and v4 handoff are governance-valid; exact Core and Team candidates pass required checks; selected Student renders canonical Pinoria readiness with honest empty/error states; no mutation authority was added; independent PRE-MAIN review has no unresolved P0/P1; no production mutation occurred.

## Dependencies and prerequisites

- Existing F2 `School > Students` manager composition remains the parent surface.
- `PLT-ACCESS` BO surface authorization and `student.profile.view` remain available.
- Existing Pinoria Companion hatch/readiness tables and `PNR-COMP-READY` semantics remain canonical.

## Lifecycle and time

F3 introduces no business lifecycle. `acquiredAt` and Water Sigil `awardedAt` are canonical stored timestamps. Presentation formats them in `Asia/Ho_Chi_Minh` without changing source values.

## Mutation safety, idempotency, and concurrency

NOT_APPLICABLE to F3 because the new contract is GET-only. Existing Pinoria mutations retain their own permissions, idempotency, transaction and concurrency contracts. Team uses a local request-liveness guard so a prior Student response cannot overwrite the newly selected Student.

## Audit and provenance

No domain audit event is created for a read. Provenance is the approved F3 spec, exact Core/Team SHAs, CI evidence and independent PRE-MAIN review.

## Policy and configuration implications

`INVARIANT`: Student BO may compose canonical Pinoria readiness but may not become its mutation authority.

`POLICY`: NOT_APPLICABLE. No configurable readiness threshold is introduced.

`DEPLOYMENT_CONFIG`: unchanged. BO host, Access application and private Core binding are reused.

## Rollout and rollback

No migration/data window exists. Rollback is source rollback of the exact Core/Team F3 deltas. Merge remains distinct from staging or production promotion.

## Stop conditions

Stop if implementation requires a new Pinoria mutation, permission widening, direct Team D1 access, mock fallback data, raw ledger exposure, weakening BO authorization, or changing F2 navigation ownership.

## Independent audit

A fresh reviewer must bind the exact F3 Core and Team heads and verify the route is GET-only, authorization is bounded, Pinoria canonical ownership is preserved, retired Companions are excluded, stale Student responses are fenced, no mutation API is surfaced, validations are green, and there is no unresolved P0/P1.

## Rollout and rollback safety

No migration or data compatibility window exists. Promotion requires separate current Jira release Job + PAP-185/applicable Directive authority; rollback is exact source rollback of the F3 Core/Team change set.

## Implementation stop conditions

Stop implementation if F3 requires permission widening, a Pinoria mutation, Team-side persistence, raw ledger/audit exposure, mock production truth, weakened BO authorization, or ownership transfer from the canonical Pinoria domain.
