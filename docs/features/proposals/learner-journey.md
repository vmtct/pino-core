---
title: Learner Journey
feature_id: learner-journey
document_type: FEATURE_SPEC
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Governance reconciliation proposal from Piner issue #12; legacy Journey docs are evidence only
surfaces: piner, pino-core, pino-team-os
related_adrs: docs/adr/0009-running-class-syllabus-session-resolution.md
code_modules:
---

# Learner Journey

## Intent

Define canonical learner progression/history across PINO Paths without collapsing all learning into one generic LMS level model.

The strongest reusable finding from the legacy Piner Journey work is:

> One canonical learner state, many projections.

Piner Journey, TOS Daily Operations, physical progress boards, Collection/Portfolio context, and future Pinoria should project shared canonical learning facts rather than maintain independent progress stores.

This proposal salvages the product model but does not promote the legacy Journey architecture or numeric curriculum baselines into current implementation authority.

## Boundary

Learner Journey owns durable curriculum position/topology and recognized learning progress for one canonical Student within a Path/track.

It does not own:

- Parent/member authentication;
- commercial Membership lifecycle;
- Session scheduling/Booking/Attendance truth;
- raw Media storage;
- all Evidence/Assessment operational workflow;
- learner-facing Collection curation;
- Practice-player UX;
- curriculum copy/CMS presentation.

Journey consumes canonical Session/Syllabus/Attendance/Evidence/Assessment facts and produces durable learner-progress/Achievement facts according to Path-owned definitions.

## Core conceptual separation

The future model must preserve distinct concepts rather than overloading one `progress` record:

- `Syllabus` — intended lesson/content context;
- `Session` — dated physical occurrence;
- learner Session context — Student-specific curriculum context inside that Session;
- `Attendance` — participation truth;
- `Evidence` — observable proof;
- `Assessment` — professional interpretation;
- `Achievement` — recognized milestone/progress result;
- `Artifact` — durable learner-owned outcome/collectible/creation;
- `Journey Progress` — durable curriculum position/topology.

Attendance may trigger specific approved progress rules, but Attendance is not universal mastery.

## Four clocks remain separate

Legacy evidence strongly supports four independent clocks that must not be collapsed into one cycle field:

1. **Enrollment Cycle** — learner-relative commercial/access window; renewal does not automatically reset curriculum history.
2. **Learning Block** — curriculum/content rhythm such as a specialty block or repertoire block.
3. **Attended-Session Counter** — learner-relative count of qualifying attended Sessions where a Path uses attendance-based checkpoints.
4. **Term / Kỳ** — PINO-wide reporting/showcase period independent of an individual enrollment cycle.

The exact duration/content of each clock is curriculum/policy definition, not automatically an architecture invariant.

## Rolling enrollment

All Paths may support rolling enrollment.

Therefore two Students in one RunningClass/Session may have different learner-relative Journey contexts.

The system must be able to resolve a Student-specific context conceptually equivalent to:

`Student + Session + Path + active learning context + applicable definition/version -> expected/optional Evidence + possible checkpoint/progress action`

TOS operations should produce canonical facts once; Piner and physical boards then project those facts.

## Path-native progression

One shared Journey architecture must not force all Paths into the same level semantics.

Legacy evidence suggests materially different progression grammars:

- Little Piner Art: participation/attendance-led checkpoints plus developmental assessment;
- ArtChitect: foundation skills/worksheet mapping plus specialty topology;
- PianoHouse: repertoire-piece-specific levels, not one global Student piano level;
- Little Piner Piano: early-years/self-paced song progression distinct from PianoHouse per-piece levels.

These differences are product evidence. Exact current counts, durations, worksheets, skills, levels, and checkpoint criteria remain Founder review/versioned-definition work.

## Versioned Journey definitions

Journey definitions must be versionable so future curriculum edits do not rewrite historical learner meaning.

A versioned definition may include, where relevant:

- topology/nodes/tracks;
- level/checkpoint definitions;
- prerequisites;
- learning-block definitions;
- worksheet-to-skill mapping;
- specialty branches;
- milestone/Achievement criteria;
- supported modalities;
- board/Piner presentation metadata;
- Path-adjusted developmental-assessment profile references.

Historical Achievement/Assessment/progress must remain interpretable against the definition/version under which it was created.

Not every curriculum definition is automatically Policy Center business policy. Technical/domain design must distinguish versioned curriculum/content definition from Founder business policy.

## EVI / developmental assessment boundary

Legacy Journey evidence treats EVI as a shared developmental-assessment framework family whose Path-specific profiles are distinct from curriculum progression.

Proposed invariant:

- curriculum progress answers what was completed/unlocked;
- EVI answers how underlying learner capabilities are developing;
- EVI must not be mechanically derived from Journey level alone;
- closed EVI snapshots are immutable point-in-time assessment records tied to the definition/profile version used at capture.

Exact EVI ownership/schema and Path pillar definitions need their own technical/readiness treatment and may become a Journey supplement rather than a separate feature.

## Access Control

### Parent/member read

Piner Journey may be read only after `member-authentication` resolves an authenticated Parent and currently authorized active Student.

Current Membership/access state may affect what future/unowned Journey content is visible/actionable, but ended or paused Membership must not rewrite vested Journey history.

### TOS staff operations

Journey-producing staff actions require canonical TOS Access permissions/scopes/context rather than job titles or UI visibility.

Candidate permission families for Founder review include:

- `learning.journey.view`
- `learning.progress.record`
- `learning.assessment.submit`
- `learning.achievement.award`
- `learning.definition.view`
- `learning.definition.manage`

These keys are **proposed only**. Exact separation, scope validity, and contextual self/assigned-class rules must be closed before approval.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity — IN_PROGRESS

- Canonical owner should be a learning/Journey capability in `pino-core`.
- Student is learner identity; Path/track/definition/version provide curriculum context.
- Journey progress/Achievement require canonical opaque IDs and durable version references.
- Evidence/Assessment/Artifact boundaries must be mapped to current Core modules rather than copied from legacy Piner docs.

### F2. Access Control, Actor Context, and Trust Zone — GAP

Need to close:

- exact staff permission registry;
- valid scopes (`GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS`) by action;
- whether progress/assessment mutation requires staff assignment/Session context in addition to permission;
- Founder curriculum-definition management boundary;
- explicit deny cases and audit requirements.

Parent read remains relationship-based member authorization, not TOS RBAC.

### F3. Lifecycle and Time — IN_PROGRESS

Strong architecture evidence:

- four clocks remain distinct;
- rolling enrollment does not reset Journey at commercial renewal;
- historical definition/version meaning is preserved.

Need to define:

- active Journey/track lifecycle;
- definition version effective-time/migration semantics;
- when attendance-relative counters reset or continue by Path;
- Achievement revocation/correction semantics, if any;
- EVI snapshot closure/correction rules.

### F4. Mutation Safety, Idempotency, and Concurrency — GAP

Need explicit rules for:

- duplicate Attendance/Evidence events not awarding duplicate progress;
- two staff submissions for one Session/checkpoint;
- progress advancement versus correction;
- prerequisite checking under concurrent mutations;
- definition changes while Sessions are in flight;
- transaction boundaries tying progress/Achievement/audit where required.

### F5. Audit and Change Provenance — GAP

Material events likely include:

- Journey definition/version publication;
- progress/checkpoint/level award or correction;
- Achievement award/correction;
- closed Assessment/EVI snapshot;
- explicit migration between Journey-definition versions.

Routine read/projection should not create business audit.

### F6. Policy, Configuration, and Decision Ownership — GAP

Need to classify legacy settings into:

- architectural invariant;
- versioned curriculum/content definition;
- Founder business policy;
- staff operational decision;
- presentation metadata.

Examples such as worksheet counts, skill counts, block durations, level counts, checkpoint criteria, and Path-specific progression grammar must not remain frontend magic constants.

### F7. Errors, Observability, and Operational Failure — GAP

Need stable failure concepts for:

- unauthorized Student/staff context;
- missing active Journey/definition;
- invalid prerequisite/progress transition;
- stale/concurrent progress mutation;
- duplicate/idempotent event;
- definition version mismatch;
- assessment conflict;
- dependency unavailable.

Operational diagnostics must separate curriculum/data-quality failures from user-facing learner messaging.

## Founder Review / Decisions Required

Before approval, close these smallest material choices:

1. Confirm the **four-clock model** as canonical architecture: Enrollment Cycle, Learning Block, Attended-Session Counter, Term.
2. Confirm that **rolling enrollment is canonical across all Paths** and renewal never resets Journey history automatically.
3. Confirm the concept separation: Attendance, Evidence, Assessment, Achievement, Artifact, Journey Progress are distinct.
4. Confirm that **Journey definitions are versioned curriculum definitions**, and that ordinary numeric/content changes do not rewrite historical progress.
5. Confirm whether EVI remains inside the Learner Journey capability as a developmental-assessment framework family, or should be split into a separate future featureId.
6. Confirm the broad staff permission decomposition above before exact scopes/context are designed.
7. Decide whether the current legacy numeric Path baselines should be imported as the first versioned definitions during technical readiness, or re-reviewed Path by Path first.

## Acceptance Criteria for approval direction

- one canonical Student Journey feeds Piner/TOS/physical projections;
- four clocks remain distinct;
- rolling enrollment does not reset historical Journey at renewal;
- Path-native progression is supported without one global LMS level grammar;
- Attendance is not universal mastery;
- historical progress/Achievement/Assessment remains tied to definition version;
- EVI is not inferred directly from Journey level;
- learner reads use member authorization;
- staff mutations use canonical TOS Access Control;
- no frontend/prototype state becomes canonical progress truth.

## Non-goals

- detailed implementation schema;
- final Path curriculum content authoring UI;
- Practice player implementation;
- Collection curation;
- Membership/Booking rules;
- importing legacy prototype code/runtime wholesale.

## Technical Readiness

Not ready. After Founder approval, technical readiness must define canonical entities, versioning/effective-time, Path adapter contracts, Session/Attendance/Evidence integration, mutation idempotency/concurrency, Access permissions/scopes/context, audit, read models, migration from any current learner-progress data, and test fixtures.

## Related

- `../intakes/piner-cluster-issue-12-2026-08-18.md`
- `../approved/member-authentication.md`
- `../approved/membership-continuity.md`
- `../current/syllabus.md`
- `../current/session-management.md`
- `../current/registration-attendance.md`
- `../../adr/0009-running-class-syllabus-session-resolution.md`

Legacy evidence:

- `feat/founder-docs-local-preview:docs/features/approved/piner-journey-architecture.md`
- `feat/founder-docs-local-preview:docs/features/approved/piner-journey-surface-semantics.md`
