# PINO Feature Specifications

This directory is the product-behavior layer between Founder intent and implementation.

## Type versus lifecycle

Everything under `docs/features/` is a **Feature Spec**. `approved/`, `proposals/`, and `current/` are lifecycle/current-state storage buckets; they are not separate document types.

Mental model:

`Feature Spec` × `Spec lifecycle status` × `Implementation status`

For example:

- `Piner Journey Architecture` = Feature Spec × `APPROVED` × `NOT_STARTED`.
- `Open Studio` current reconstruction = Feature Spec × `RECONSTRUCTED` × `IMPLEMENTED`.
- `Workforce Scheduling` = Feature Spec × `PROPOSED` × `NOT_STARTED`.

Founder Docs may therefore present Proposed items as a lifecycle filter/Founder Review queue rather than as a separate peer document type.

## Status model

- `RECONSTRUCTED` — derived from current code, tests, migrations, and accepted ADRs. Useful as current-state documentation, but not yet Founder-approved as future implementation authority.
- `PROPOSED` — a future behavior proposal. It must not be implemented merely because it exists here.
- `APPROVED` — Founder-approved behavior and implementation authority unless explicitly superseded or reconciled by a later authority decision.
- `SUPERSEDED` — historical only.

Implementation state is tracked separately (`IMPLEMENTED`, `PARTIAL`, `NOT_STARTED`) so a document can describe current code without implying Founder approval of every reconstructed detail.

## Rule for AI contributors

Before implementing business behavior, read the minimum relevant authority set: the applicable approved Feature Specs, referenced/related ADRs, and current reconstructed behavior where implementation already exists.

Only `APPROVED` Feature Specs are direct product-behavior implementation authority.

If two authoritative sources materially disagree, do not infer a winner from document type, file location, recency guess, or implementation convenience. Stop before implementation, identify the conflicting statements, surface the smallest Founder/architecture decision required, reconcile or supersede the documentation explicitly, and only then continue.

A later Approved Feature Spec may supersede a narrowly identified behavior inside an older Approved Feature Spec only when the newer document says so explicitly. Read both, preserve the older history, and apply the scoped reconciliation rather than assuming that newer file date alone wins.

If current code conflicts with an approved spec, surface the drift rather than silently choosing one side.

The purpose of this gate is to detect semantic/authority conflicts before implementation effort is spent.

## Current reconstructed features

- `current/open-studio.md`
- `current/running-classes.md`
- `current/syllabus.md`
- `current/session-management.md`
- `current/registration-attendance.md`
- `current/identity-trial.md`
- `current/membership-access-booking.md`

## Approved

- `approved/piner-member-space.md`
- `approved/piner-authentication.md`
- `approved/piner-home-state-engine.md`
- `approved/piner-journey-architecture.md`
- `approved/piner-journey-surface-semantics.md`
- `approved/piner-ui-language-and-journey-context.md`
- `approved/piner-collection-access.md`
- `approved/piner-explore-campaigns.md`
- `approved/piner-explore-session-types.md`
- `approved/piner-practice-resources.md`
- `approved/piner-practice-family-access.md`
- `approved/piner-open-studio-request-flow.md`
- `approved/piner-membership-lifecycle.md`
- `approved/piner-membership-lifecycle-provenance.md`
- `approved/open-studio-guest-eligibility.md`

## Proposed / Founder Review

- `proposals/d1-observation.md`
- `proposals/te-pa-operating-model.md`
- `proposals/workforce-scheduling.md`
- `proposals/staffing-demand-resolution.md`
