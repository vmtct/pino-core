---
title: Feature Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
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

What Implementation agent may implement in this slice.

## Non-goals

What Implementation agent must not expand into.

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

For staff-facing PINO Team work, distinguish authentication, surface entitlement, and feature authorization. Do not infer permission truth from TOS/BO UI placement. Follow the approved Access Control contract for `surfaceApplicability`, TOS-derived entry, and explicit BO entry.

## Lifecycle and time

States/transitions/effective time/timezone/clock semantics. Mark `NOT_APPLICABLE` with reason when appropriate.

## Mutation safety, idempotency, and concurrency

Protected invariants, D1 transaction boundary, idempotency/deduplication, stale-edit/conflict behavior, and retry semantics.

## Audit and provenance

Required audit/domain history events, actor/target/reason/before-after metadata, and atomicity.

## Policy and configuration implications

State relevant F6 classifications. Reference Policy Center contracts when the slice materializes Founder-configurable `POLICY`.

## Team Surface Decision

Required when this feature or implementation slice touches the `pino-team-os` staff platform. Otherwise write `NOT_APPLICABLE` with reason.

The decision must conform to the current PINO Team surface doctrine and reusable shell foundation on Team OS main.

```yaml
surface: TOS | BO | DUAL
primary_device: MOBILE | DESKTOP

tos:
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

Canonical target surfaces:

- TOS — Team Ops, mobile-first, target host `tos.pinohouse.art`.
- BO — Back Office, desktop-first, target host `bo.pinohouse.art`.

Rules:

- `READY_FOR_IMPLEMENTATION` does not authorize inventing a new PINO Team surface/navigation model.
- A feature may inherit an already-approved TOS app family / BO sidebar slot without a new Founder decision.
- `founder_layout_review: PENDING` means prototype/UI exploration may continue, but final navigation architecture is not implementation authority.
- If implementation requires a new global TOS app family, changes the max-five contextual footer rule, mixes Pinoria into mentor pedagogy, adds learner Check-in/out actions inside mentor pedagogy, replaces the BO grouped-sidebar model, or collapses TOS and BO into one workspace/navigation contract, stop for Founder review.
- Existing prototype branches are UX evidence, not shell authority. Runtime implementation should begin from current Team OS main and compose the canonical `TosShell` / `BoShell` rather than merge/cherry-pick an old prototype wholesale.
- TOS/BO placement is not authorization. TOS entry is derived from canonical operational authority under Access Control; BO requires effective `team.bo.access`, then every feature still requires its own permission + scope + context.
- Target hostnames are deployment architecture, not production-release authorization.

## Errors and observability

Stable caller-facing errors, private diagnostics, correlation IDs, redaction, dependency failure behavior, and health/readiness impact.

## Required tests

Automated unit/integration/E2E/security/concurrency cases required for Definition of Done.

For TOS/BO UI slices, include app-boundary tests or review evidence that verifies the declared `Team Surface Decision` is preserved. Protected slices must test that surface-entry visibility cannot substitute for server authorization.

## Validation commands

Repository-standard commands plus any slice-specific local integration checks.

## Release risk classification

Declare the release safety profile (A/B/C), risk signals, required staging mode, and evidence required before production promotion. This profile is evidence policy only; current Jira release Job + PAP-185/applicable Directives own Production authority. Unclassified release work fails closed to Class C.

## Rollout and rollback safety

Migration ordering, compatibility window if any, rollback limitations, and what is explicitly not authorized for production.

## Implementation stop conditions

Stop and report rather than invent behavior when any listed unresolved condition is encountered.

For a PINO Team surface, unresolved or contradictory TOS/BO placement is a stop condition when the work would otherwise create a new shell/navigation contract. Missing canonical permission `surfaceApplicability` is also a stop condition for protected staff UI/runtime wiring.

## Definition of Done

Observable implementation completion criteria. Include docs/spec alignment and no unresolved P0/P1 drift.

For a PINO Team surface, Definition of Done also includes alignment with the approved TOS/BO placement, shell contract, and Access Control surface-entitlement boundary.

## Independent audit

Require a fresh spec ↔ code/migrations ↔ tests review before staging/production readiness for material behavior.

For PINO Team UI work, the audit must also verify surface placement (`TOS | BO | DUAL`), TOS app family / BO sidebar group, TOS footer limit/theme orientation, protected pedagogy boundaries, and that UI/switcher state does not act as authorization authority.
