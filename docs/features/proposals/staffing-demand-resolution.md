---
title: Staffing Demand Resolution
spec_status: PROPOSED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Proposal only; founder approval required before implementation
surfaces: pino-team-os
related_adrs:
code_modules:
---

# Staffing Demand Resolution

## Intent

Translate the current learning timetable into explicit staffing demand without hard-coding one staff member per class or forcing Managers to infer headcount manually.

This proposal is the bridge between Delivery (`RunningClass` / `Session`) and future Workforce scheduling.

## Proposed Flow

```text
Running Class / Session
        |
        v
Founder Staffing Policy
        |
        v
Coverage Demand Compiler
        |
        v
Weekly Coverage Demand
        |
        v
Manager Coverage Assignment
```

Delivery states what PINO is running. Founder policy states what human capability that delivery requires. The Manager selects which real Staff member satisfies the demand.

## Coverage Demand

A Coverage Demand is a time-bounded requirement for a capability or operating responsibility. It should include enough provenance to explain why it exists, for example:

- time interval;
- required capability/archetype;
- quantity;
- source type;
- source IDs (`Session`, `RunningClass`, center baseline, or future event);
- room when canonical room modeling exists;
- staffing policy version;
- whether demand is minimum, expected Premium, preferred support, or conditional float.

## Demand Classes

### Center Baseline Demand

Each operating day currently produces two PA responsibilities independent of class count:

- one `PA-ACA` operating responsibility;
- one `PA-Reception` operating responsibility.

These are center-level shared capacities and must not be multiplied automatically by simultaneous classes.

`PA-Reception` remains reception-primary. Conditional float availability is not equivalent to guaranteed classroom coverage.

### Teacher Demand

TE demand is normally generated from the active learning topology and Founder staffing policy rather than from a generic rule such as `one RunningClass = one TE`.

## Path-specific Resolution

### Little Piner

Little Piner Art and Little Piner Piano share the same Little Piner room and Early Years TE archetype.

When two cohorts intentionally overlap through the recurring Bridge Block, their TE demand may merge into one continuous coverage interval when:

- they are in the same LP room;
- the same TE capability can serve both;
- combined learner/instructional load stays within the configured manageable capacity;
- no other explicit policy requires separate coverage.

Example:

```text
LPA 18:00-19:30
LPP       19:00-20:30

Resolved demand:
EARLY_YEARS_TE 18:00-20:30 x1
```

The overlap itself must not automatically generate an additional PA demand.

### PianoHouse

PianoHouse remains a fixed-cohort model. Distinct cohorts generate distinct coverage obligations even when the same qualified TE can be assigned to consecutive cohorts.

Example:

```text
PI cohort A 18:00-19:30 -> PIANO_TE x1
PI cohort B 19:30-21:00 -> PIANO_TE x1
```

The later cohort should remain available for older secondary, high-school, and adult learners rather than being treated as a scheduling defect solely because it is less suitable for younger children.

### ArtChitect

ArtChitect demand should reflect active studio/room coverage rather than assuming synchronized whole-class instruction. When multiple AC learners or timetable entries effectively form one continuous room operating window under one mentor capacity, policy may resolve them into one `AC_CREATIVE_MENTOR` coverage interval.

Routine AC arrival/photo support does not create a dedicated classroom PA requirement because `PA-Reception` can provide that support while remaining reception-primary, subject to real reception load.

## Capacity Semantics

The demand compiler should distinguish at least conceptually:

- instructional capacity: learner load one TE can manage at acceptable baseline quality;
- room/physical capacity;
- experience support: additional PA attention that improves service but is not necessarily minimum viable instructional capacity.

Concurrency alone is not sufficient evidence that more Staff are required.

## Fallback and Service State

Founder policy may distinguish:

- target/expected Premium coverage;
- minimum continuity floor;
- tolerated short fallback window;
- persistent staffing gap requiring Manager escalation.

For example, a TE absence for one or two isolated sessions may permit a qualified PA/curriculum fallback and produce a degraded-but-valid service state. Persistent TE absence should remain an unresolved staffing/service-quality exception rather than silently becoming the normal model.

## Room Dependency

The current `RunningClass` implementation does not yet canonically own a room. Any future staffing compiler that depends on room-sharing or studio topology will require an explicit canonical room/facility model or an equivalent approved source of room assignment.

Until that exists, room-based merge rules remain proposal-level business logic and must not be inferred from Path name alone.

## Proposed Domain Rules

- Do not infer staffing quantity from class count alone.
- Do not treat `PA-Reception` as guaranteed classroom headcount.
- Do not assign a specific person inside Founder staffing policy.
- Do not attach permanent weekly Staff identity directly to `RunningClass` as schedule truth.
- Preserve demand provenance so a Manager can understand which timetable facts and policy version created each requirement.
- Published week demand/coverage should remain historically explainable after later policy changes.

## UX Implications

The Manager planner should render Coverage Demand over the existing class timetable and make unresolved demand obvious.

A useful visual distinction is:

- class/room demand;
- center PA baseline;
- TE coverage;
- preferred support;
- conditional float;
- uncovered or degraded coverage.

## Acceptance Criteria

Not defined until Founder approval. This proposal must not be used as implementation authority.

## Non-goals

- This proposal does not implement an optimization algorithm that automatically chooses Staff.
- It does not require rolling delivery for PianoHouse.
- It does not create extra PA demand merely because Little Piner cohorts overlap.

## Related

- `workforce-scheduling.md`
- `te-pa-operating-model.md`
- `../current/running-classes.md`
- `../current/session-management.md`
