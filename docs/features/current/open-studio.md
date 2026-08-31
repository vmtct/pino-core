---
title: Legacy Snapshot — Open Studio
feature_kind: LEGACY_SNAPSHOT
spec_status: SUPERSEDED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Reconstructed from current code and accepted ADRs; founder review required
surfaces: pino-web, pino-team-os
related_adrs: 0006, 0009, 0011
code_modules: src/modules/delivery, src/transport/http/routes/open-studio.ts, src/transport/founder/founder-transport.ts
---

# Open Studio

> Historical current-state evidence only. This mock Open Studio model is not semantic authority for the greenfield capability and is superseded by `open-studio-plg` and ADR 0029. The recorded `IMPLEMENTED` status describes the runtime being retired, not the greenfield target.

## Intent

Expose bounded, real PINO session availability to families and accept public registrations without making the public website the owner of capacity or delivery rules.

## Behavior

- Public clients can list upcoming Open Studio Sessions and read a Session detail.
- A family can submit one Public Registration for a Session with an idempotency key.
- A successful submission creates a one-seat capacity hold.
- Founder Ops can inspect registrations, confirm or cancel them, and later record attended or no-show outcomes.

## Domain Rules

- Running Class expresses recurring schedule intent; Session is dated runtime truth.
- Session owns effective capacity and availability is derived rather than directly edited.
- D1 constraints/triggers are the authoritative final-seat concurrency boundary.
- Open Studio is a Session access offer, not a curriculum entity.
- Public Registration remains pre-canonical intake until eligible attendance promotes identity.

## UX Implications

- Public surfaces display only canonical Session availability returned by Core.
- Sold-out Sessions must not be presented as bookable.
- Registration submission must be retry-safe through idempotency.
- Founder UI should make holding, confirmed, cancelled, attended, and no-show outcomes distinguishable.

## Acceptance Criteria

- Public Open Studio can list bounded future Sessions from Core.
- A valid registration can claim capacity without overbooking the Session.
- Duplicate network retries do not create duplicate logical registrations.
- Founder can confirm/cancel registrations and record attendance outcomes.

## Related

- ADR 0006 — Open Studio delivery and capacity.
- ADR 0009 — Running Class, Syllabus, and Session resolution.
- ADR 0011 — Founder read contract completion.
