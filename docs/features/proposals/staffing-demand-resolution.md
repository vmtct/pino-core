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

Translate the current learning timetable into explicit staffing demand without hard-coding one Staff member per class or forcing Managers to infer headcount manually.

This proposal is the bridge between Delivery (`RunningClass` / `Session`) and future Workforce scheduling.

Coverage Demand is intentionally separate from planning cadence. TE demand may be resolved through monthly recurring class commitments while PA/TA demand may be resolved through weekly Shift Assignments. Both ultimately contribute to one Daily Coverage view.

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
Weekly / Dated Coverage Demand
        |
        +-------------------------+
        |                         |
        v                         v
TE monthly planning          PA weekly planning
        |                         |
        +------------+------------+
                     |
                     v
            Manager finalization
                     |
                     v
               Daily Coverage
```

Delivery states what PINO is running. Founder policy states what human capability that delivery requires. The Manager selects which real Staff member satisfies the demand and may finalize a coverage interval that differs from the system's preferred alignment when operationally appropriate.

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

Coverage Demand describes what human capability the operation needs. It does not dictate whether that need is staffed through a monthly recurring TE commitment, a weekly PA shift, a short-term replacement, or an explicit Manager override.

## Enrollment timing versus schedule mode

Workforce must not overload the word `rolling`.

Current Premium delivery uses rolling enrollment: a Student may begin/upgrade Premium without waiting for a course-intake, Term, or repertoire-block boundary.

That does not determine how the Student attends after enrollment.

Relevant schedule modes include:

- **PianoHouse:** rolling-entry + fixed recurring time slot/cohort.
- **ArtChitect:** rolling-entry + flexible attendance inside a configured studio operating window.
- **Little Piner:** rolling-entry with configured cohort/session topology.

Coverage Demand is derived from actual operating windows and participation topology, not from enrollment timing alone.

## Demand Classes

### Center Baseline Demand

Each operating day currently produces two PA responsibilities independent of class count:

- one `PA-ACA` operating responsibility;
- one `PA-Reception` operating responsibility.

In staff-facing UX, the `PA-ACA` function may be called `TA`. `TA` is not a separate canonical role.

These are center-level shared capacities and must not be multiplied automatically by simultaneous classes.

`PA-Reception` remains reception-primary. Conditional float availability is not equivalent to guaranteed classroom coverage.

Under the current evening operating policy, these responsibilities are normally resolved through one continuous `17:30-21:00` PA Shift Template with split/broken evening shifts disabled. This is effective Founder policy, not a permanent domain invariant.

### Teacher Demand

TE demand is normally generated from the active learning topology and Founder staffing policy rather than from a generic rule such as `one RunningClass = one TE`.

TE demand should normally produce system recommendations aligned closely to the actual class/studio coverage interval. Exact class-time alignment is not universally a hard constraint: Manager may intentionally finalize a wider or differently bounded TE coverage interval unless another approved policy forbids it.

TE demand is generally resolved into monthly recurring class/studio commitments because Teacher continuity and learner relationship matter more than generic weekly labor availability.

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

The overlap itself must not automatically generate an additional PA/TA demand.

### PianoHouse

PianoHouse is a rolling-entry, fixed-slot cohort model.

A Student may start Premium at any valid point in the repertoire calendar, but then participates through a configured recurring cohort/time slot. Distinct cohort windows therefore generate distinct coverage obligations even when Students inside a cohort are at different learner-relative Journey states.

Example:

```text
PI cohort A 18:00-19:30 -> PIANO_TE x1
PI cohort B 19:30-21:00 -> PIANO_TE x1
```

The Manager may finalize one qualified TE against both consecutive obligations while preserving the fact that there are two class-derived demands.

The later cohort should remain available for older secondary, high-school, and adult learners rather than being treated as a scheduling defect solely because it is less suitable for younger children.

Rolling enrollment must not be interpreted as permission for arbitrary arrival times inside the PianoHouse cohort.

### ArtChitect

ArtChitect is a rolling-entry, flexible studio-window model.

Students may arrive at different valid times inside an active studio operating window (for example around `18:00`, `19:00`, or `19:30`) while capacity and policy permit. Exact arrival windows, learner duration, and checkout semantics should be explicit configurable policy.

Staffing demand should therefore reflect the effective room/studio coverage interval and expected concurrency rather than assuming synchronized whole-class instruction or one TE obligation per Student arrival.

When multiple AC learners/timetable entries form one continuous studio operating window under one mentor capacity, policy may resolve them into one `AC_CREATIVE_MENTOR` coverage interval.

Routine AC arrival/photo support does not create a dedicated classroom TA requirement because `PA-Reception` can provide that support while remaining reception-primary, subject to real reception load.

## Capacity Semantics

The demand compiler should distinguish at least conceptually:

- instructional capacity: learner load one TE can manage at acceptable baseline quality;
- room/physical capacity;
- experience support: additional TA/PA attention that improves service but is not necessarily minimum viable instructional capacity;
- expected concurrency inside a flexible studio window where arrivals are not synchronized.

Concurrency alone is not sufficient evidence that more Staff are required, but flexible attendance windows must not be modeled as zero-demand gaps merely because no single cohort start timestamp represents the room.

## Planning Cadence Semantics

Coverage Demand and Staff planning cadence are different concepts.

### TE

- class/studio-oriented;
- recurring monthly commitment;
- system may use TE availability/preferences and continuity to recommend assignments;
- Manager finalizes actual recurring coverage;
- recommended timing should normally align closely to demand but may be overridden.

### PA / TA

- house-oriented;
- weekly shift planning;
- Staff requests available Shift Offerings;
- Manager finalizes actual weekly assignments;
- current evening Shift Offering is one continuous `17:30-21:00` block with no split shift while current policy remains active.

Both are rendered together in the Daily Coverage view.

## Staff Absence and Reality Divergence

A planned assignment and an actual absence must remain separate historical facts.

When a TE or PA reports Leave / Absence:

- the original assignment remains recorded;
- the affected occurrence is marked unavailable/absent;
- relevant Coverage Demand becomes unresolved until explicitly resolved;
- Manager may assign a replacement, use an approved fallback, or record an explicit degraded-service/operating override.

Workforce does not currently need a Sick Leave policy, annual leave balance, paid/unpaid status, medical evidence, or entitlement model. Optional reason metadata such as Personal, Sick, Emergency, or Other is descriptive only.

`PA-Reception` must not automatically satisfy an absent `PA-ACA` / TA baseline. Any temporary reallocation is a Manager decision and should remain explainable.

## TE Request for TA Support

A TE may remain present yet request additional TA support for a specific Session/date.

This should create support demand that is conceptually different from absence-driven replacement demand.

Examples of support reasons include:

- high learner load;
- D1/new learners;
- behavioral/regulation support;
- special activity;
- recording/evidence needs;
- other operating complexity.

The TE requests support; Manager decides whether and how to assign available TA capacity. `PA-Reception` must not be silently borrowed as guaranteed TA coverage.

## Fallback and Service State

Founder policy may distinguish:

- target/expected Premium coverage;
- minimum continuity floor;
- tolerated short fallback window;
- persistent staffing gap requiring Manager escalation.

For example, a TE absence for one or two isolated Sessions may permit a qualified PA/TA plus standardized-curriculum fallback and produce a degraded-but-valid service state. Persistent TE absence should remain an unresolved staffing/service-quality exception rather than silently becoming the normal model.

Fallback policy may vary by Path and capability. A standardized Little Piner Session and an advanced Piano Session need not have the same continuity floor.

## Room Dependency

The current `RunningClass` implementation does not yet canonically own a room. Any future staffing compiler that depends on room-sharing or studio topology will require an explicit canonical room/facility model or an equivalent approved source of room assignment.

Until that exists, room-based merge rules remain proposal-level business logic and must not be inferred from Path name alone.

## Proposed Domain Rules

- Do not infer staffing quantity from class count alone.
- Rolling enrollment and schedule/arrival flexibility are separate concepts.
- Coverage Demand does not determine Staff planning cadence by itself.
- TE demand is generally resolved through monthly class/studio-oriented commitments; PA/TA demand is generally resolved through weekly house-oriented shifts.
- Do not treat `TA` as a separate canonical role from PA; it is the staff-facing name for the `PA-ACA` function.
- Do not treat `PA-Reception` as guaranteed classroom headcount.
- Do not assign a specific person inside Founder staffing policy.
- Do not attach permanent weekly Staff identity directly to `RunningClass` as schedule truth.
- Preserve demand provenance so a Manager can understand which timetable facts and policy version created each requirement.
- TE-to-demand time alignment should be recommended/surfaced, not universally hard-enforced.
- A Staff Absence must not erase the original planned assignment.
- A TE Support Request must not be interpreted as TE absence.
- The current `17:30-21:00` no-split PA evening shift is an effective policy/template, not a timeless domain invariant.
- Published demand/coverage should remain historically explainable after later policy changes.

## UX Implications

The Manager planner should render Coverage Demand over the existing class/studio timetable and make unresolved demand obvious.

A useful visual distinction is:

- fixed-slot class/cohort demand;
- flexible studio-window demand;
- center PA baseline;
- monthly TE recurring coverage;
- weekly PA/TA shift coverage;
- preferred support;
- conditional float;
- reported absence;
- support request;
- uncovered or degraded coverage.

The planning UI should separate Monthly Teachers and Weekly Assistants, while the operational Daily Coverage view should merge both into one timeline so Manager can act on real coverage rather than on the planning mechanism that produced it.

## Acceptance Criteria

Not defined until Founder approval. This proposal must not be used as implementation authority.

## Non-goals

- This proposal does not implement an optimization algorithm that automatically chooses Staff.
- It does not implement payroll or leave-entitlement policy.
- It does not require exact class-time alignment for every TE assignment.
- It does not turn PianoHouse rolling enrollment into flexible arrival scheduling.
- It does not create extra PA demand merely because Little Piner cohorts overlap.
- It does not make `TA` a separate canonical role from PA.

## Related

- `workforce-scheduling.md`
- `te-pa-operating-model.md`
- `../approved/piner-journey-architecture.md`
- `../current/running-classes.md`
- `../current/session-management.md`
