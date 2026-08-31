---
title: Legacy Snapshot — Running Classes
feature_kind: LEGACY_SNAPSHOT
spec_status: SUPERSEDED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Reconstructed from current code and accepted ADRs; founder review required
surfaces: pino-team-os
related_adrs: 0009, 0011
code_modules: src/modules/delivery/application/running-class-service.ts, src/transport/founder/founder-transport.ts
---

# Running Classes

> Historical current-state evidence only. Multi-weekday Running Class and current materialization/capacity semantics are superseded by `delivery-occurrence-capacity` and ADR 0029. The recorded `IMPLEMENTED` status remains current-runtime evidence.

## Intent

Maintain the recurring operational schedule master used to materialize dated PINO Sessions.

## Behavior

- Founder can create and edit a Running Class.
- A Running Class belongs to one Path Program.
- It stores one or more recurrence weekdays, local start/end times, default capacity, and lifecycle status.
- Schedule edits affect only future materializations; existing Session timestamps remain historical snapshots.

## Domain Rules

- Timezone is PINO-local `Asia/Ho_Chi_Minh`.
- Running Class is schedule intent, not attendance or curriculum truth.
- Default capacity may be overridden by a Session.
- Session materialization must validate the selected local date against the Running Class recurrence.

## UX Implications

Founder Ops should expose Path, weekdays, local times, capacity, and status without requiring UTC knowledge.

## Acceptance Criteria

- Founder can create an active Running Class with at least one weekday.
- Founder can edit schedule metadata without mutating existing Session timestamps.
- Session creation can reference the Running Class as its schedule master.
