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

Define the human operating model that sits on top of PINO's curriculum and delivery architecture so staffing, recruitment, fallback, scheduling, and future policy automation use the same language.

## Core Roles

### Pino Assistant (PA)

PA is the shift-bound operational backbone of PINO. The current daily baseline is two PA responsibilities:

- `PA-ACA`: classroom/operations support across the active learning environment.
- `PA-Reception`: reception-primary support for arrivals, parents, visitors, and ArtChitect photo coverage; may temporarily float to classroom support when reception demand allows.

PA staffing is center-level shared operating capacity rather than one PA per class.

### Teacher (TE)

TE is the class-bound expertise and relationship layer. Long-run Premium delivery expects TE presence, but short TE absences should not automatically halt operation when standardized curriculum and qualified PA fallback can preserve continuity.

TE may be scheduled tightly to class windows instead of full operating shifts.

## Staffing Doctrine

- PA is shift-bound.
- TE is class-bound.
- TE is expected for the intended Premium experience, but not necessarily a hard blocker for one or two isolated absences.
- A short fallback period is degraded-but-valid service, not the desired steady state.
- Persistent TE absence is a Manager staffing/service-quality problem and should surface as an exception.
- Additional PA presence improves experience, individual attention, evidence quality, transitions, and resilience; it does not automatically define minimum instructional viability.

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

## Path Delivery Topology

### Little Piner

LPA and LPP share one Little Piner room. Their schedules may overlap intentionally through a structural interdisciplinary Bridge Block.

Example pattern:

- outgoing cohort uses the Bridge as consolidation/relaxation/social application;
- incoming cohort uses the same Bridge as warm-up/orientation/context.

The two cohorts may share one Early Years TE across the overlap. The overlap itself does not automatically require an extra PA when total instructional load remains within the TE's manageable room capacity.

### PianoHouse

PianoHouse currently uses clear fixed cohorts rather than rolling entry.

The later `19:30-21:00` cohort is not inherently a weak product slot; it is poorly fitted for younger children but appropriate for older secondary students, high-school students, and adults. The cohort model should remain clear to support expansion into those groups.

### ArtChitect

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

- PA: current shift, active rooms/classes, evidence, alerts, checkout obligations.
- TE: assigned classes, students, curriculum focus, expert observations, and performance/creative depth.
- Manager: staffing gaps, coverage, TE continuity, PA allocation, and overrides.

## Acceptance Criteria

Not defined until Founder approval. This proposal must not be used as implementation authority.

## Non-goals

- This proposal does not define payroll rates as canonical domain rules.
- It does not make TE optional as the intended long-run Premium staffing model.
- It does not create a separate staff hierarchy level for every capability.

## Related

- `workforce-scheduling.md`
- `staffing-demand-resolution.md`
