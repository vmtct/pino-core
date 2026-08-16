---
title: Running Classes
spec_status: RECONSTRUCTED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Reconstructed from current code and accepted ADRs; founder review required
surfaces: pino-team-os
related_adrs: 0009, 0011, 0013
code_modules: src/modules/delivery/application/running-class-service.ts, src/transport/founder/founder-transport.ts
---

# Running Classes

## Intent

Maintain the recurring operational schedule master used to materialize dated PINO Sessions.

## Behavior

- Founder can create and edit a Running Class.
- A Running Class belongs to one Path Program.
- It stores one or more recurrence weekdays, local start/end times, default capacity, and lifecycle status.
- The canonical recurrence set is multi-weekday; the legacy singular recurrence field is compatibility state only.
- Schedule edits affect only future materializations; existing Session timestamps remain historical snapshots.

## Domain Rules

- Timezone is PINO-local `Asia/Ho_Chi_Minh`.
- Running Class is schedule intent, not attendance, enrollment timing, or curriculum truth.
- Default capacity may be overridden by a Session.
- Session materialization must validate the selected local date against the complete canonical Running Class recurrence set.
- Multi-weekday recurrence does not imply flexible Student arrival time; Path-specific attendance/schedule semantics are separate.

## UX Implications

Founder Ops should expose Path, all recurrence weekdays, local times, capacity, and status without requiring UTC knowledge.

## Acceptance Criteria

- Founder can create an active Running Class with at least one weekday.
- One Running Class may recur on multiple weekdays without being duplicated into separate class identities.
- Founder can edit schedule metadata without mutating existing Session timestamps.
- Session creation can reference the Running Class as its schedule master and validates against the full recurrence set.

## Related

- ADR 0009 — Running Class, Syllabus, and Session resolution.
- ADR 0011 — Founder read contract completion.
- ADR 0013 — Multi-weekday Running Class recurrence.
