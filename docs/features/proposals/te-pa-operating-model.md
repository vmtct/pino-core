---
title: TE and PA Operating Model
spec_status: PROPOSED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Proposal only; founder approval required before implementation
surfaces: pino-team-os
related_adrs:
code_modules:
---

# TE and PA Operating Model

## Intent

Define the human operating model that sits on top of PINO's curriculum and delivery architecture so staffing, recruitment, fallback, scheduling, absence handling, and future policy automation use the same language.

## Core Roles

### Pino Assistant (PA)

PA is the shift-bound operational backbone of PINO. The current daily baseline is two PA responsibilities:

- `PA-ACA`: classroom/operations support across the active learning environment. In staff-facing UX this function may be called `TA`.
- `PA-Reception`: reception-primary support for arrivals, parents, visitors, and ArtChitect photo coverage; may temporarily float to classroom support when reception demand allows.

`TA` is not a separate canonical Staff role. It is the operating/user-facing name for the `PA-ACA` function.

PA staffing is center-level shared operating capacity rather than one PA per class.

The current evening operating policy uses one continuous PA shift from `17:30-21:00` and does not open split/broken evening shifts. This should remain an effective Shift Template/policy rather than a permanent domain invariant.

### Teacher (TE)

TE is the class-bound expertise and relationship layer. Long-run Premium delivery expects TE presence, but short TE absences should not automatically halt operation when standardized curriculum and qualified PA fallback can preserve continuity.

TE planning is monthly and should be anchored to recurring class commitments rather than weekly generic shifts. TE coverage should normally be scheduled close to actual class demand, but the system should recommend this alignment rather than universally hard-enforce exact start/end matching. Manager remains the final scheduling authority.

## Staffing Doctrine

- TE follows the class; TA follows the house.
- PA is shift-bound shared operating capacity.
- TE is class-bound expertise and relationship capacity.
- TE planning is monthly because class continuity and recurring relationships matter.
- TA/PA planning is weekly because it represents shared house operating capacity.
- TE-to-class time alignment is a recommendation unless an approved policy explicitly makes a constraint hard.
- TE is expected for the intended Premium experience, but not necessarily a hard blocker for one or two isolated absences.
- A short fallback period is degraded-but-valid service, not the desired steady state.
- Persistent TE absence is a Manager staffing/service-quality problem and should surface as an exception.
- Additional PA presence improves experience, individual attention, evidence quality, transitions, and resilience; it does not automatically define minimum instructional viability.
- `PA-Reception` is reception-primary and conditional float; it must not be treated as guaranteed classroom TA capacity.

## Teacher Monthly Planning

TE should not use the same weekly shift-registration flow as TA.

Before a month is finalized, TE may provide:

- recurring availability;
- preferred classes/cohorts;
- preferred time windows;
- known conflicts or constraints.

These are planning inputs, not self-assignment authority.

The system may propose class-aligned recurring assignments by matching current timetable demand, TE capability, continuity, and availability/preferences. Manager reviews and finalizes the month.

A finalized Teacher Coverage Assignment should remain linked to the relevant recurring class/coverage source and effective month. It may carry a Manager-selected coverage interval that is slightly wider or otherwise different from the exact class window.

Example:

```text
Piano cohort A: 18:00-19:30
System suggestion: TE Bao 18:00-19:30
Manager finalizes: TE Bao 17:45-19:45
```

The latter may produce an informational warning or alignment score, but should not be rejected solely because it is not an exact match.

## PA / TA Weekly Planning

TA uses weekly operating planning.

Current evening policy:

```text
EVENING PA SHIFT
17:30-21:00
splitAllowed = false
```

TA should request or register availability against the full active Shift Offering rather than opening broken sub-shifts such as T1/T2 under the current policy.

Manager then finalizes the actual PA assignments for the week. The Staff request and final assignment remain distinct historical facts.

## Leave / Absence

PINO's current PTE operating model should not introduce a Sick Leave or leave-entitlement domain merely to support scheduling.

The Workforce concept is `Staff Absence`: the Staff member reports that they cannot cover one or more planned assignment occurrences.

Optional reason metadata may include values such as:

- Personal;
- Sick;
- Emergency;
- Other.

These are descriptive reasons only. Workforce does not currently own annual leave balance, paid/unpaid status, medical proof, entitlement, or HR leave policy.

A Staff Absence must not erase the original schedule. The original assignment records what was planned; Absence records why reality diverged; the subsequent coverage resolution records how PINO responded.

This shared absence concept applies to both TE and PA, even though the affected coverage semantics differ.

### TE absence

A reported TE absence may create a class-specific coverage gap. Manager may resolve it using:

- a qualified replacement TE;
- an approved qualified TA/PA continuity fallback;
- an explicit degraded-service override where policy permits.

### PA / TA absence

A reported `PA-ACA` absence creates a gap in the center's committed classroom/operations baseline. `PA-Reception` must not be silently converted into full ACA coverage. Any temporary reallocation or degraded operating state should be explicit.

## TE Request for TA Support

A TE may request additional TA support for a specific Session/date while still remaining present and responsible for the class.

This is a separate operational flow from Leave / Absence.

Possible reasons include:

- higher learner load;
- D1/new learners;
- behavioral/regulation support;
- special activity;
- recording/evidence needs;
- other operating complexity.

A TE Support Request should create visible support demand for Manager review. The TE does not directly assign a TA, and the request must not automatically borrow `PA-Reception` away from reception-primary duties.

## Teacher Archetypes

### Little Piner — Early Years Facilitator

Little Piner Art (LPA) and Little Piner Piano (LPP) share the same underlying teacher archetype.

Primary recruitment source:

- students/young adults with warm, child-friendly temperament;
- strong nature, energy, proactiveness, and trainability.

Priority characteristics:

1. warmth and natural rapport with young children;
2. proactiveness;
3. ability to hold attention, transition, and regulation;
4. communication and storytelling;
5. trainability;
6. sufficient Art/Piano competence to operate standardized curriculum.

LPP curriculum is intentionally standardized and easy to onboard, so deep Piano specialization is not the main hiring constraint for Little Piner.

The same Early Years TE can operate LPA, LPP, and the recurring interdisciplinary Bridge Block when appropriately trained.

### PianoHouse — Piano Specialist

PianoHouse TE has the highest specialist scarcity.

Preferred source:

- students formally studying Piano, including younger university/conservatory cohorts whose absolute performance skill may still be developing but whose commitment and availability can be more stable.

Observed hiring implication:

- experienced working musicians or strong band players may have broader career options and higher flight risk;
- formally enrolled Piano students may have narrower alternative opportunities, a larger sourcing pool, and stronger long-term commitment despite lower initial playing maturity.

Selection should therefore optimize for:

- minimum technical threshold;
- learning trajectory;
- teaching temperament;
- reliability and schedule stability;
- commitment;
- level-specific capability.

PianoHouse may eventually distinguish certifications such as Core levels versus Advanced levels instead of requiring every TE to teach the full ladder from day one.

Because specialist replacement is hardest here, retention investment and a stronger long-term compensation/commitment model are strategically most valuable for PianoHouse TE.

### ArtChitect — Creative Mentor

ArtChitect learners are more self-directed in slot and progression, so TE value is not primarily whole-class instruction.

The TE acts as a studio mentor who observes, asks, challenges, inspires, and helps learners deepen intent without taking ownership away from the learner.

Priority characteristics:

- visual/artistic ability;
- vibe match with PINO;
- curiosity;
- strong open-ended conversation;
- ability to inspire and prompt rather than only correct technique;
- relationship continuity and reliability.

A technically strong artist who is passive, closed, or purely corrective may be a weaker fit than a moderately stronger communicator with good aesthetic judgment and creative curiosity.

## Enrollment versus schedule semantics

`Rolling enrollment` and `schedule flexibility` are separate concepts and must not be represented by one overloaded `rolling` flag.

### Enrollment mode

Current Premium model uses rolling entry: a Student may begin/upgrade Premium at any valid time rather than waiting for a course intake boundary, Term boundary, or the start of a repertoire block.

### Attendance / schedule mode

After enrollment, the Path determines how the Student participates in time:

- PianoHouse: rolling-entry + fixed recurring time slot/cohort.
- ArtChitect: rolling-entry + flexible studio-window attendance.
- Little Piner: rolling-entry while operating through its configured cohort/session topology.

Staffing and coverage must derive from the actual schedule/attendance mode rather than assuming rolling enrollment means free arrival at any time.

## Path Delivery Topology

### Little Piner

LPA and LPP share one Little Piner room. Their schedules may overlap intentionally through a structural interdisciplinary Bridge Block.

Example pattern:

- outgoing cohort uses the Bridge as consolidation/relaxation/social application;
- incoming cohort uses the same Bridge as warm-up/orientation/context.

The two cohorts may share one Early Years TE across the overlap. The overlap itself does not automatically require an extra PA when total instructional load remains within the TE's manageable room capacity.

### PianoHouse

PianoHouse uses rolling enrollment into clear fixed recurring cohorts/time slots.

A Student may upgrade or begin Premium without waiting for the beginning of a formal course/repertoire cycle, but then chooses/holds a configured recurring slot such as `18:00-19:30` or `19:30-21:00` according to the active delivery policy.

Therefore:

- rolling enrollment does not mean flexible arrival time;
- the cohort/time window remains operationally explicit;
- learners within the same cohort may still be at different learner-relative Journey states because they can enter at different points in the repertoire rotation.

The later `19:30-21:00` cohort is not inherently a weak product slot; it is poorly fitted for younger children but appropriate for older secondary students, high-school students, and adults. The cohort model should remain clear to support expansion into those groups.

### ArtChitect

ArtChitect uses rolling enrollment with a more flexible studio-window attendance model.

Within an active studio operating window, different Students may arrive at different valid times (for example around `18:00`, `19:00`, or `19:30`) while the room remains open and capacity/policy permits. Exact allowed arrival windows, duration, capacity, and checkout semantics should remain explicit policy rather than being inferred from the word `rolling`.

ArtChitect behaves more like a studio/room-demand model than a synchronized cohort. Learners may be at different curriculum states while one Creative Mentor TE manages the room and rotates attention.

Because the AC room sits near reception and does not normally require a dedicated PA, `PA-Reception` can cover routine arrival/photo support while remaining reception-primary.

## Capability Model

Operational role and capability should be distinct concepts.

Possible future capabilities include:

- `PA_ACA`
- `PA_RECEPTION`
- `EARLY_YEARS_TE`
- `LP_ART_READY`
- `LP_PIANO_READY`
- `LP_BRIDGE_READY`
- `PIANO_CORE_TE`
- `PIANO_ADVANCED_TE`
- `AC_CREATIVE_MENTOR`

A scheduling resolver should match Coverage Demand to Staff capability rather than relying only on a generic role value such as `TE`.

## UX Implications

Team OS should present role-specific work rather than a generic task manager:

- TA / `PA-ACA`: weekly shift requests, current full operating shift, active rooms/classes, evidence, alerts, and checkout obligations.
- `PA-Reception`: weekly shift requests, reception-primary duties, arrivals/parents, AC photo support, and conditional float status.
- TE: monthly class commitments, assigned Sessions/students, curriculum focus, expert observations, Report Leave, and Request TA Support.
- Manager: monthly TE planning, weekly PA planning, staffing gaps, support requests, absences, continuity, and overrides.

Scheduling UI must distinguish fixed-slot cohort coverage from flexible studio-window coverage; neither should be inferred from enrollment timing.

## Acceptance Criteria

Not defined until Founder approval. This proposal must not be used as implementation authority.

## Non-goals

- This proposal does not define payroll rates as canonical domain rules.
- It does not define leave entitlement or a Sick Leave policy.
- It does not make `TA` a separate canonical role from PA.
- It does not make TE optional as the intended long-run Premium staffing model.
- It does not require TE start/end times to exactly equal class start/end times.
- It does not create a separate staff hierarchy level for every capability.
- It does not equate rolling enrollment with flexible arrival/attendance scheduling.

## Related

- `workforce-scheduling.md`
- `staffing-demand-resolution.md`
- `../approved/piner-journey-architecture.md`
