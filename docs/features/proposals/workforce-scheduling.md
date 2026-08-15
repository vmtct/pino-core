---
title: Workforce Scheduling
spec_status: PROPOSED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Proposal only; founder approval required before implementation
surfaces: pino-team-os
related_adrs:
code_modules:
---

# Workforce Scheduling

## Intent

Provide a canonical weekly scheduling model that derives staffing needs from PINO's actual learning timetable while keeping Founder policy, Manager scheduling, and Staff requests as separate responsibilities.

The goal is to let the Manager schedule real people without requiring them to remember Path-specific staffing rules each week.

## Current Business Baseline

PINO currently plans two Pino Assistants (PA) as the daily operating baseline:

- `PA-ACA`: shift-bound classroom/operations capacity.
- `PA-Reception`: shift-bound reception capacity, including arrival/parent handling and ArtChitect photo support; it may temporarily float into classroom support when reception load allows.

`PA-Reception` is not guaranteed classroom headcount and must not be counted as a second committed classroom PA.

Teachers (TE) are class-bound expertise capacity. They may be scheduled tightly to actual class windows rather than full operating shifts.

## Proposed Behavior

### Founder

Founder configures staffing policy, not individual weekly assignments. Examples include:

- center baseline PA demand;
- Path-specific TE archetype and coverage expectations;
- capacity thresholds;
- whether simultaneous demand can share one TE;
- fallback/degraded-service rules;
- conditional PA support rules.

### Manager

Manager operates a weekly scheduling cycle:

1. prepare the week;
2. publish available Shift Offerings;
3. collect Staff Shift Requests;
4. lock requests at cutoff;
5. review generated staffing demand against availability;
6. create Final Shift Assignments and Coverage Assignments;
7. publish the final schedule;
8. manage explicit exceptions during the active week.

### Staff

Staff registers requested availability/shifts before cutoff. The original request remains historically visible even when the Manager finalizes a different assignment.

## Proposed Domain Model

### Weekly Schedule Cycle

A per-week workforce lifecycle with proposed states:

`PREPARING -> OPEN_FOR_REQUESTS -> REGISTRATION_LOCKED -> MANAGER_REVIEW -> PUBLISHED -> ACTIVE -> CLOSED`

### Shift Offering

A concrete weekly/day instance of a Shift Master such as `S1`, `S2`, `C1`, `C2`, `T1`, or `T2`.

Shift Master remains the static time dictionary; Shift Offering represents what is actually open in a given week.

### Staff Shift Request

What a Staff member requests or declares as available. It is editable until cutoff and retained after finalization.

### Final Shift Assignment

What PINO actually assigns after Manager review. It is distinct from the Staff Shift Request.

### Coverage Demand

A system-generated statement that a time interval requires a capability or operational responsibility. Demand may be sourced from:

- center baseline operation;
- one or more Running Classes/Sessions;
- an approved staffing policy;
- an explicit event/exception in future architecture.

### Coverage Assignment

The concrete Staff member who satisfies a Coverage Demand for the relevant interval.

## Proposed Domain Rules

- `Staff Shift Request != Final Shift Assignment`.
- `Staff Shift != Student Session`.
- `Final Shift Assignment != Class Coverage Assignment`.
- PA is normally shift-bound shared operating capacity.
- TE is normally class-bound expertise capacity.
- Multiple simultaneous classes do not automatically imply one PA per class.
- `PA-Reception` is reception-primary and only conditionally borrowable as float capacity.
- Manager assigns people; Manager does not silently redefine Founder staffing policy.
- If Manager overrides a staffing gap or policy expectation, the override should be explicit and auditable.
- Published schedules are historical snapshots. Later policy changes apply to future unpublished scheduling cycles, not retroactively.

## Staffing Policy Versioning

Founder-defined staffing policies should be versioned and effective-dated. A generated Coverage Demand should retain the policy version that produced it so historical schedules remain explainable after policy changes.

## UX Implications

The Manager planner should be demand-aware rather than a generic HR calendar. It should place learning timetable demand and human coverage on the same weekly timeline.

The Manager should be able to see:

- class/room demand;
- two daily PA baseline responsibilities;
- TE coverage windows;
- uncovered demand;
- conditional fallback/degraded coverage;
- Staff requested shifts versus final assignments.

The UI should bring staffing obligations to the timetable rather than require the Manager to infer them from separate task lists.

## Acceptance Criteria

Not defined until Founder approval. This proposal must not be used as implementation authority.

## Non-goals

- This proposal does not implement payroll or compensation.
- It does not make every class require a dedicated PA.
- It does not put weekly Staff identity directly onto Running Class as canonical schedule truth.
- It does not replace the existing Delivery model for Running Class and Session.

## Related

- `te-pa-operating-model.md`
- `staffing-demand-resolution.md`
- `../current/running-classes.md`
- `../current/session-management.md`
