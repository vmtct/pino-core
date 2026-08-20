---
title: Feature Runtime Handoff v1
document_type: CODEX_HANDOFF
feature_id: replace-me
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: DRAFT
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved parent feature spec
parent_spec: docs/features/approved/replace-me.md
---

# Feature Runtime Handoff v1

## Purpose

State the exact implementation slice this handoff authorizes and why it exists now.

Parent spec authority wins if this handoff conflicts with it.

## Scope

What Codex may implement in this slice.

## Non-goals

What Codex must not expand into.

## Dependencies and prerequisites

List required feature/runtime dependencies and required readiness state.

## Module and ownership boundary

Owning repository/module, cross-module contracts, and prohibited persistence coupling.

## Canonical model and contracts

Entities, IDs, inputs/outputs, and ownership boundaries used by this slice.

## Persistence and migration

Schema/migration/seed changes, constraints, indexes, compatibility, and migration safety.

## Access and trust boundary

Actors, trust zones, permissions/scopes/contextual rules, server enforcement, and explicit deny behavior. Mark `NOT_APPLICABLE` with reason only when genuinely irrelevant.

## Lifecycle and time

States/transitions/effective time/timezone/clock semantics. Mark `NOT_APPLICABLE` with reason when appropriate.

## Mutation safety, idempotency, and concurrency

Protected invariants, D1 transaction boundary, idempotency/deduplication, stale-edit/conflict behavior, and retry semantics.

## Audit and provenance

Required audit/domain history events, actor/target/reason/before-after metadata, and atomicity.

## Policy and configuration implications

State relevant F6 classifications. Reference Policy Center contracts when the slice materializes Founder-configurable `POLICY`.

## TOS Layout Decision

Required when this feature or implementation slice touches the `pino-team-os` surface. Otherwise write `NOT_APPLICABLE` with reason.

The decision must conform to the current Team OS `docs/tos-adaptive-workspace-doctrine-v1.md` and reusable shell foundation on TOS main.

```yaml
workspace: OPS | BO | DUAL
primary_device: MOBILE | DESKTOP

ops:
  app_family: CA_LAM | LOP_HOC | VIEC | PINORIA | NONE
  entry_context:
  footer_items: []   # maximum 5
  theme:
  primary_action:
  capture_requirements:

bo:
  sidebar_group:
  subnavigation:
  primary_layout: QUEUE | TABLE | SPLIT_VIEW | FORM | TIMELINE | CANVAS | NONE

shared:
  permission_context:
  cross_domain_links:

founder_layout_review: APPROVED | PENDING
```

Rules:

- `READY_FOR_CODEX` does not authorize inventing a new Team OS navigation model.
- A feature may inherit an already-approved Ops app family / BO sidebar slot without a new Founder decision.
- `founder_layout_review: PENDING` means prototype/UI exploration may continue, but final navigation architecture is not implementation authority.
- If implementation requires a new global Ops app family, changes the max-five contextual footer rule, mixes Pinoria into mentor pedagogy, adds learner Check-in/out actions inside mentor pedagogy, or replaces the BO grouped-sidebar model, stop for Founder review.
- Existing prototype branches are UX evidence, not shell authority. Runtime implementation should begin from current TOS main and compose the canonical shell rather than merge/cherry-pick an old prototype wholesale.

## Errors and observability

Stable caller-facing errors, private diagnostics, correlation IDs, redaction, dependency failure behavior, and health/readiness impact.

## Required tests

Automated unit/integration/E2E/security/concurrency cases required for Definition of Done.

For TOS UI slices, include app-boundary tests or review evidence that verifies the declared `TOS Layout Decision` is preserved.

## Validation commands

Repository-standard commands plus any slice-specific local integration checks.

## Rollout and rollback safety

Migration ordering, compatibility window if any, rollback limitations, and what is explicitly not authorized for production.

## Codex stop conditions

Stop and report rather than invent behavior when any listed unresolved condition is encountered.

For a TOS surface, unresolved or contradictory layout placement is a stop condition when the work would otherwise create a new shell/navigation contract.

## Definition of Done

Observable implementation completion criteria. Include docs/spec alignment and no unresolved P0/P1 drift.

For a TOS surface, Definition of Done also includes alignment with the approved TOS Adaptive Workspace placement and shell contract.

## Independent audit

Require a fresh spec ↔ code/migrations ↔ tests review before staging/production readiness for material behavior.

For TOS UI work, the audit must also verify workspace placement (`OPS | BO | DUAL`), app family/sidebar group, footer limit/theme orientation, and protected pedagogy boundaries against the declared `TOS Layout Decision`.
