---
title: Legacy Snapshot — Session Management
feature_kind: LEGACY_SNAPSHOT
spec_status: SUPERSEDED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Reconstructed from current code and accepted ADRs; founder review required
surfaces: pino-team-os, pino-web
related_adrs: 0006, 0009, 0011
code_modules: src/modules/delivery/application/session-service.ts, src/modules/delivery/infrastructure/d1/session-availability.ts
---

# Session Management

> Historical current-state evidence only. The current access-offer, materialization, and dated-hold model is superseded by `delivery-occurrence-capacity`, `participation-attendance-visit-diary`, `open-studio-plg`, and ADR 0029. The recorded `IMPLEMENTED` status remains current-runtime evidence.

## Intent

Represent each dated learning occurrence as immutable runtime truth for scheduling, capacity, access offers, registrations, and bookings.

## Behavior

- Founder materializes a Session from a Running Class, published Syllabus, local date, booking window, and access offers.
- Local Running Class times are converted to stored UTC timestamps.
- Founder can inspect effective capacity/remaining seats and update capacity where allowed.

## Domain Rules

- Existing Session start/end timestamps do not change when the Running Class schedule later changes.
- Effective capacity is resolved from Session override, Running Class default, then legacy fallback.
- Capacity cannot be reduced below effective allocations.
- Booking opens before booking closes, and booking closes no later than Session start.
- Access offers are explicit and may contain more than one canonical route.

## UX Implications

Founder UI should display PINO-local dates/times and derived remaining capacity while sending explicit canonical timestamps to Core.

## Acceptance Criteria

- A valid Running Class + published Syllabus can materialize a dated Session.
- Availability reflects active holds and confirmed allocations.
- Invalid booking windows or capacity reductions are rejected by Core.
