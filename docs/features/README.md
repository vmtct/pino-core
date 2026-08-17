# PINO Feature Specifications

This directory is the product-behavior layer between founder intent and implementation.

## Status model

- `RECONSTRUCTED` — derived from current code, tests, migrations, and accepted ADRs. Useful as current-state documentation, but not yet founder-approved as future implementation authority.
- `PROPOSED` — a future behavior proposal. It must not be implemented merely because it exists here.
- `APPROVED` — founder-approved behavior and implementation authority unless superseded by a newer approved spec or accepted ADR.
- `SUPERSEDED` — historical only.

Implementation state is tracked separately (`IMPLEMENTED`, `PARTIAL`, `NOT_STARTED`) so a document can describe current code without implying founder approval of every reconstructed detail.

## Rule for AI contributors

Before implementing business behavior, read the relevant feature spec and referenced ADRs. Only `APPROVED` feature specs are direct implementation authority. If code conflicts with an approved spec, surface the drift rather than silently choosing one side.

## Approved features

- `approved/tos-access-control.md`
- `approved/tos-access-control-greenfield-bootstrap.md` — Founder-approved greenfield bootstrap clarification; overrides only staff-migration/dual-auth assumptions in the base Access Control spec.

## Current reconstructed features

- `current/open-studio.md`
- `current/running-classes.md`
- `current/syllabus.md`
- `current/session-management.md`
- `current/registration-attendance.md`
- `current/identity-trial.md`
- `current/membership-access-booking.md`

## Proposals

- `proposals/d1-observation.md`
- `proposals/te-pa-operating-model.md`
- `proposals/workforce-scheduling.md`
- `proposals/staffing-demand-resolution.md`
