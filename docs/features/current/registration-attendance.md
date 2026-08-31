---
title: Legacy Snapshot — Registration & Attendance
feature_kind: LEGACY_SNAPSHOT
spec_status: SUPERSEDED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Reconstructed from current code and accepted ADRs; founder review required
surfaces: pino-web, pino-team-os
related_adrs: 0005, 0006, 0011
code_modules: src/modules/delivery/application/registration-service.ts, src/modules/delivery/application/lifecycle-service.ts, src/modules/delivery/application/attendance-service.ts
---

# Registration & Attendance

> Historical current-state evidence only. Trial activation, Booking/Registration lifecycle coupling, and old Attendance consequences are superseded by `participation-attendance-visit-diary`, `recurring-learning-commercial-spine`, and ADR 0029. The recorded `IMPLEMENTED` status remains current-runtime evidence.

## Intent

Carry a family from pre-canonical public intake through founder-confirmed attendance evidence without conflating a lead registration with a canonical Student booking.

## Behavior

- Public Registration begins in a pre-canonical lifecycle with capacity protection.
- Founder can confirm or cancel a holding registration.
- Founder can record attended or no-show for a confirmed registration.
- Eligible attended evidence can participate in canonical identity promotion and first Trial activation.

## Domain Rules

- Public Registration and canonical Booking are different concepts.
- Attendance commands are idempotent trusted operations.
- No-show does not create canonical identity or Trial.
- Attendance evidence, identity promotion, guardian resolution, Trial activation, command receipt, and audit mutations are transactionally composed where required.

## UX Implications

Founder Ops should prioritize pending registrations and require explicit confirmation before attendance is recorded.

## Acceptance Criteria

- A holding registration can be confirmed or cancelled exactly once per logical command.
- A confirmed registration can be marked attended or no-show.
- No-show creates no new canonical identity or Trial.
- Eligible attendance can trigger the configured canonical promotion flow atomically.
