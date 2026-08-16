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

Provide a canonical workforce scheduling model that derives staffing needs from PINO's actual learning timetable while keeping Founder policy, Manager scheduling, and Staff planning inputs as separate responsibilities.

The model intentionally uses different planning cadences for Teachers and Assistants:

- TE follows class/studio coverage and is planned as a recurring monthly commitment.
- TA follows the house and is planned as weekly operating capacity.

The Manager remains the final scheduling authority. System-generated alignment and staffing recommendations should guide the Manager without silently becoming hard constraints unless an approved policy explicitly requires one.

## Enrollment timing versus workforce timing

`Rolling enrollment` describes when a Student may enter Premium. It does not mean every Path has flexible arrival times and it does not directly define Staff planning cadence.

Current delivery semantics relevant to Workforce include:

- PianoHouse: rolling-entry + fixed recurring time slot/cohort.
- ArtChitect: rolling-entry + flexible attendance within a configured studio operating window.
- Little Piner: rolling-entry with configured cohort/session topology.

Workforce planning must derive coverage from the actual fixed-slot or studio-window operating demand rather than from enrollment timing alone.

## Current Business Baseline

PINO currently plans two Pino Assistant (PA) responsibilities as the daily operating baseline:

- `PA-ACA`: shift-bound classroom/operations capacity. In staff-facing UX this function may be called `TA`.
- `PA-Reception`: shift-bound reception capacity, including arrival/parent handling and ArtChitect photo support; it may temporarily float into classroom support when reception load allows.

`TA` is not a separate canonical Staff role from PA. It is the user-facing operating name for the `PA-ACA` function.

`PA-Reception` is not guaranteed classroom headcount and must not be counted as a second committed classroom TA.

Teachers (TE) are learning-environment expertise and relationship capacity. TE planning is monthly and should normally align closely to actual fixed cohort or studio coverage demand, but this alignment is a recommendation rather than a universal hard scheduling constraint.

### Current evening PA shift policy

As of the current operating model, evening PA coverage uses one continuous shift:

`17:30-21:00`

The current evening policy does not open split or broken shifts. This should be represented as an active Shift Template / Founder policy rather than a permanent domain invariant so future operating windows can evolve without redesigning Workforce.

## Proposed Responsibility Model

### Founder

Founder configures staffing policy, not individual weekly/monthly assignments. Examples include:

- center baseline PA demand;
- active Shift Templates and whether split shifts are allowed;
- Path-specific TE archetype and coverage expectations;
- capacity/concurrency thresholds;
- whether simultaneous learning demand can share one TE;
- fallback/degraded-service rules;
- conditional PA support rules;
- effective dates and policy versions.

### Manager

Manager finalizes real people against staffing demand.

Manager responsibilities include:

- finalizing monthly TE coverage commitments;
- finalizing weekly PA/TA assignments;
- reviewing system suggestions and warnings;
- resolving leave/absence-driven coverage gaps;
- resolving TE requests for TA support;
- publishing operating schedules;
- recording explicit overrides when actual operations intentionally diverge from Founder policy.

System recommendations must not silently redefine Manager authority. For example, a fixed cohort scheduled `18:00-19:30` may suggest TE coverage `18:00-19:30`, while Manager may finalize `17:45-19:45` unless another approved rule forbids it. The system may warn/score the difference rather than reject it.

For a flexible studio window, the recommendation should align to the required room coverage interval rather than to each learner's individual arrival time.

### Teacher (TE)

TE does not use the same weekly shift-registration flow as TA.

Before a month is finalized, TE may provide:

- monthly recurring availability;
- preferred classes/cohorts/studio windows;
- preferred time windows;
- constraints or conflicts relevant to the upcoming month.

These inputs help the system and Manager propose recurring coverage. They do not give TE unilateral ownership of a class/studio assignment. Manager finalization remains authoritative.

A finalized TE commitment should remain linked to the relevant recurring coverage source rather than becoming only a raw weekday/time record.

### Assistant / TA

TA uses weekly shift planning because TA represents shared house operating capacity rather than cohort relationship continuity.

TA flow is:

1. relevant weekly Shift Offerings are opened;
2. TA registers requested available days/shifts;
3. requests lock at cutoff;
4. Manager finalizes assignments;
5. the published week remains historically distinguishable from the original request.

The current evening Shift Offering should use the full `17:30-21:00` window and should not be split into T1/T2 or other broken evening shifts while the current policy remains active.

## Proposed Planning Lifecycles

### Teacher Monthly Cycle

A recurring monthly planning lifecycle, conceptually:

`PREPARING -> COLLECTING_INPUT -> MANAGER_REVIEW -> PUBLISHED -> ACTIVE -> CLOSED`

The monthly plan should primarily express recurring TE coverage commitments against fixed cohorts/classes or studio coverage sources for the effective month.

### PA Weekly Cycle

A weekly operating-capacity lifecycle, conceptually:

`PREPARING -> OPEN_FOR_REQUESTS -> REGISTRATION_LOCKED -> MANAGER_REVIEW -> PUBLISHED -> ACTIVE -> CLOSED`

The weekly plan should primarily express full Shift Template assignments such as the current evening `17:30-21:00` shift.

Both planning horizons converge into one Daily Coverage view during operation.

## Proposed Domain Model

### Teacher Monthly Cycle

The month-level planning lifecycle for recurring TE coverage.

### Teacher Availability / Preference

Teacher-provided planning input such as recurring availability or preferred class/studio windows. This is not the final assignment.

### Teacher Coverage Assignment

The Manager-finalized recurring commitment of a qualified TE to a class/studio coverage source for an effective month. It may store a coverage interval that differs from the exact preferred interval when Manager intentionally chooses a wider/different window.

### Shift Template

A Founder-controlled operating-time definition. The current evening template is `17:30-21:00` with split shifts disabled.

### PA Weekly Cycle

The week-level lifecycle for PA operating assignments.

### Shift Offering

A concrete weekly/day instance of an active Shift Template.

### PA Shift Request

What a PA/TA requests or declares as available for a weekly Shift Offering. It is editable until cutoff and retained after finalization.

### Final PA Shift Assignment

What PINO actually assigns after Manager review. It is distinct from the PA Shift Request.

### Coverage Demand

A system-generated statement that a time interval requires a capability or operational responsibility. Demand may be sourced from:

- center baseline operation;
- one or more Running Classes/Sessions;
- a flexible studio operating window represented by approved delivery policy/source;
- an approved staffing policy;
- an explicit event/exception in future architecture.

### Coverage Assignment

A concrete Staff member satisfying Coverage Demand for the relevant interval. TE recurring monthly commitments and PA weekly shifts may both contribute to the Daily Coverage view, but their planning semantics remain distinct.

### Staff Absence

An operational record that a Staff member cannot cover one or more planned assignments/occurrences.

Workforce does not currently model leave entitlement, paid/unpaid leave, medical proof, annual balances, or a Sick Leave policy. Optional reason values such as Personal, Sick, Emergency, or Other are metadata only.

The original assignment must remain in history. Absence records why reality diverged from plan; coverage resolution records how PINO responded.

### Staff Support Request

A request for additional operating support while the requesting TE remains present. A TE may request TA support for a specific Session/date, for example due to learner load, D1/new learners, special activities, recording/evidence needs, or other operating reasons.

A support request is not an absence and does not let the TE directly assign another Staff member. Manager resolves the request.

## Proposed Domain Rules

- `Teacher planning != PA weekly shift planning`.
- `Teacher Availability/Preference != Teacher Coverage Assignment`.
- `PA Shift Request != Final PA Shift Assignment`.
- `Staff Shift != Student Session`.
- `Final PA Shift Assignment != Class/Studio Coverage Assignment`.
- Rolling enrollment does not imply flexible arrival scheduling.
- `TA` is the staff-facing name for the `PA-ACA` function, not a separate canonical Staff role.
- PA is normally shift-bound shared operating capacity.
- TE is normally learning-environment expertise and relationship capacity.
- TE planning is monthly; PA/TA planning is weekly.
- TE-to-demand time alignment should be recommended and surfaced, not universally hard-enforced.
- Multiple simultaneous classes do not automatically imply one PA per class.
- Flexible ArtChitect arrivals should resolve into studio-window demand rather than one TE demand per learner arrival.
- `PA-Reception` is reception-primary and only conditionally borrowable as float capacity.
- The current evening PA shift is `17:30-21:00` with no broken evening shift, but this belongs to effective Founder policy rather than permanent domain structure.
- Manager assigns people; Manager does not silently redefine Founder staffing policy.
- If Manager overrides a staffing gap or policy expectation, the override should be explicit and auditable.
- A Staff Absence must not erase/rewrite the original planned assignment.
- A TE Support Request means the TE remains scheduled/present and requests additional TA capacity; it must not be treated as leave.
- Published schedules are historical snapshots. Later policy changes apply to future unpublished scheduling cycles, not retroactively.

## Staffing Policy Versioning

Founder-defined staffing policies and Shift Templates should be versioned/effective-dated where later changes would otherwise make historical schedules ambiguous.

A generated Coverage Demand should retain the policy version that produced it so historical schedules remain explainable after policy changes.

## UX Implications

The Manager planner should be demand-aware rather than a generic HR calendar.

It should expose three complementary planning/operating surfaces:

1. **Monthly Teachers** — recurring class/cohort/studio TE commitments, availability/preferences, alignment suggestions, and Manager finalization.
2. **Weekly Assistants** — full PA/TA Shift Offerings, requests, and final assignments.
3. **Daily Coverage** — the merged operational truth showing fixed cohorts, flexible studio windows, TE coverage, PA baseline coverage, absences, support requests, uncovered demand, and explicit overrides.

The Manager should be able to distinguish:

- requested inputs versus finalized assignments;
- fixed-slot class demand versus flexible studio-window demand;
- class/studio demand versus center operating demand;
- two daily PA baseline responsibilities;
- TE coverage windows;
- uncovered demand;
- conditional fallback/degraded coverage;
- Staff Absence versus Staff Support Request.

The UI should bring staffing obligations to the timetable rather than require the Manager to infer them from separate task lists.

## Acceptance Criteria

Not defined until Founder approval. This proposal must not be used as implementation authority.

## Non-goals

- This proposal does not implement payroll, leave entitlement, or compensation policy.
- It does not make every class require a dedicated PA.
- It does not make `TA` a third canonical Staff role beside PA and TE.
- It does not put permanent weekly Staff identity directly onto Running Class as canonical schedule truth.
- It does not require TE coverage windows to exactly equal class/studio demand boundaries.
- It does not replace the existing Delivery model for Running Class and Session.
- It does not equate rolling enrollment with flexible Student arrival time.

## Related

- `te-pa-operating-model.md`
- `staffing-demand-resolution.md`
- `../approved/piner-journey-architecture.md`
- `../current/running-classes.md`
- `../current/session-management.md`
