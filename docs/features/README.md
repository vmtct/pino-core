# PINO Feature Specifications

This directory is the product-behavior layer between founder intent and implementation.

## Status model

- `RECONSTRUCTED` — derived from current code, tests, migrations, and accepted ADRs. Useful as current-state documentation, but not yet founder-approved as future implementation authority.
- `PROPOSED` — a future behavior proposal. It must not be implemented merely because it exists here.
- `APPROVED` — founder-approved behavior and implementation authority unless superseded by a newer approved spec or explicitly reconciled architecture decision.
- `SUPERSEDED` — historical only.

Implementation state is tracked separately (`IMPLEMENTED`, `PARTIAL`, `NOT_STARTED`) so a document can describe current code without implying founder approval of every reconstructed detail.

## Rule for AI contributors

Before implementing business behavior, read the minimum relevant authority set: the applicable approved feature specs, referenced/related ADRs, and current reconstructed behavior where implementation already exists.

Only `APPROVED` feature specs are direct product-behavior implementation authority.

If two authoritative sources materially disagree, do not infer a winner from document type, file location, recency guess, or implementation convenience. Stop before implementation, identify the conflicting statements, surface the smallest Founder/architecture decision required, reconcile or supersede the documentation explicitly, and only then continue.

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
- `approved/open-studio-guest-eligibility.md`

## Proposals

- `proposals/d1-observation.md`
- `proposals/te-pa-operating-model.md`
- `proposals/workforce-scheduling.md`
- `proposals/staffing-demand-resolution.md`
