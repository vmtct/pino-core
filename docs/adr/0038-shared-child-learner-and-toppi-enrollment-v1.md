# ADR 0038: Shared child learner identity and Toppi enrollment v1

## Status

Accepted

## Context

ADR 0037 established the PINO umbrella boundary before Toppi semantics were fully resolved. Subsequent Founder review changed several assumptions that materially affect Toppi implementation and the shared learner boundary.

The production `StudentProfile` is already the stable child learner record used by guardian relationships, parent access resolution, Pinoria compatibility, participation, and Classroom Diary. PINO House and Toppi are both child-facing experiences operated through the same staff platform and intended to use one Piner Space shell. Creating a second Toppi child identity would duplicate guardian and app-access state without adding a distinct person fact.

Toppi product semantics are also now fixed enough for the first commercial/operational slice: Confident Communication and Language Foundation are separate Programs, each has its own Level 1-10 journey, and Level progression visualizes completed service/time/commercial commitment rather than measured competency.

This ADR supersedes only the conflicting Toppi and child-learner portions of ADR 0037. Its shared Person, Pinoria, Visit-versus-Attendance, surface, Lead, and modular-monolith principles remain in force.
## Decision

### 1. `StudentProfile` is the shared child learner identity

`StudentProfile` is promoted from PINO House-only compatibility identity to the canonical shared child learner profile used across PINO child-learning domains.

It is not the neutral umbrella `Person` and does not replace future Person support for adults, Staff, parents, or other human roles. A future additive Person link remains allowed.

A child must not receive separate PINO House and Toppi learner identities merely because the learning domains differ.

### 2. Guardian relationship and parent app access are shared

Guardian relationship remains relational state; no `guardianId` or mutable `appAccess` flag is embedded on StudentProfile.

An active child learning relationship requires at least one active GuardianRelationship unless a separately approved exceptional policy exists.

Parent access to a child context is derived from authenticated ParentUser + active GuardianRelationship + active StudentProfile. PINO House and Toppi do not create separate parent-access graphs.
### 3. Toppi has two canonical Programs

The buyer-facing classes are canonical Toppi Programs:

- `CONFIDENT_COMMUNICATION` / Tự tin giao tiếp;
- `LANGUAGE_FOUNDATION` / Vững nền ngôn ngữ.

They are not observation-focus aliases and do not share one Level state. The same StudentProfile may participate in both Programs with independent Level progression.

Each Program has three derived Stages:

```text
Confident Communication: Spark 1-3 → Connect 4-6 → Present 7-10
Language Foundation:     Core 1-3  → Expand 4-6  → Master 7-10
```

Stage is derived from Program + Level and is not independently mutable.
### 4. Level progression is deterministic service progression

For both Programs, one Level is one 12-unit progression cycle with nominal weekly cadence.

Completing Unit 12 completes the Level. For Levels 1-9, the deterministic successor is Level N+1. Completing Level 10 completes that Program; there is no implicit Level 11.

Level answers how far the family has progressed through committed/completed service. Competency is measured independently and does not gate normal advancement.

Competency policies may be added later only as explicit, versioned additive policy; they must not silently redefine historical Level semantics.

### 5. Instructional Band is separate from Stage

Toppi v1 delivery routing derives:

```text
Levels 1-5  → FOUNDATION / Nền tảng → A + B
Levels 6-10 → DEVELOPMENT / Phát triển → B + C
```

Instructional Band is delivery architecture. ProgramStage is semantic progression. A Stage may therefore span both bands.
### 6. Enrollment, package, and placement are separate facts

The first Toppi commercial/operational spine uses:

```text
StudentProfile
  ↓
ToppiEnrollment (Program × Level relationship)
  ↓
ToppiLevelPackage (12 Service Units)
  ↓
ToppiEnrollmentPlacement
  ↓
ToppiDeliverySlot
```

`ToppiEnrollment` identifies the learner's Program-Level participation relationship for one Level cycle. `ToppiLevelPackage` owns the bounded 12-unit commercial/service entitlement. `ToppiEnrollmentPlacement` owns the effective recurring seat assignment. `ToppiDeliverySlot` owns physical schedule and capacity.

DeliverySlot does not decide A/B/C routing. One physical slot may host learners from both Programs and multiple Levels.

Package lifecycle v1 is `DRAFT → ACTIVE → COMPLETED`, with `CANCELLED`; `SUPERSEDED` exists only for correction/exception lineage, not ordinary renewal.
### 7. Unit settlement and absence are distinct from competency

For a valid scheduled Toppi participation:

- `PRESENT` consumes exactly one Service Unit and advances the learner unit;
- `ABSENT` also consumes exactly one Service Unit and advances the learner unit;
- authorized learner Pause suppresses ExpectedPresence, Attendance, unit creation, and unit consumption;
- shared Core calendar exclusion/cancellation suppresses the qualifying occurrence and unit consumption;
- same-operating-week makeup may recover the learning experience but never consumes an additional unit or creates the next learner unit.

Attendance, Visit, Service Unit settlement, Classroom Diary, and competency Assessment remain distinct facts.

### 8. Level completion includes one operating-week break

After Unit 12 completes a Level, the learner takes exactly one qualifying Toppi operating week off before the successor Level may start.

This is learner lifecycle, not a CalendarExclusion and not a Pause. During the break there is no regular ExpectedPresence, learner unit, or Service Unit consumption for that Program.

A successor Level package may be prepared in `DRAFT` before completion, but becomes `ACTIVE` only at the first authorized qualifying occurrence after the mandatory break.
### 9. Renewal preserves academic continuity without fake activity

Normal renewal prepares the deterministic successor Level N+1. If renewal is absent, the completed Level remains historical truth and the successor remains merely eligible.

No renewal after the break creates no fake ABSENT attendance and no backdated package activation. A later renewal starts at the next qualifying occurrence after activation.

Seat continuity may be held by bounded renewal/grace policy, but commercial grace does not create free Service Units and does not itself activate the successor package.

### 10. BO and Piner Space are shared surfaces

BO is one PINO Team Back Office with domain workspaces. Toppi is a workspace/section inside the same BO shell and authorization system, not a second canonical owner.

Piner Space is the shared guardian/learner application shell. Authentication, child switching, guardian access, shared Diary/media/Pinoria identity, and basic profile context are shared; PINO House and Toppi may present different themes and domain projections.

Neither BO nor Piner Space owns Toppi Enrollment truth.
## Consequences

- Toppi runtime may reference the existing canonical `student_profiles` identity rather than manufacturing `ToppiLearner` identity rows.
- Existing PINO House StudentProfile consumers remain valid; this ADR changes canonical scope, not historical IDs.
- Guardian and parent-app authorization stay shared and are not duplicated in Toppi.
- Toppi Enrollment must be implemented inside a dedicated Toppi module even though learner identity is shared.
- Competency Assessment and Specialty remain separate Toppi capabilities and must not gate the first Enrollment slice.
- Existing PINO House Subscription/Enrollment tables are not reused as Toppi canonical records merely because Service Unit patterns are similar.

## Invariants

1. One child learner has one shared StudentProfile across PINO House and Toppi.
2. GuardianRelationship is shared relational state; parent access is derived, not stored as a boolean on StudentProfile.
3. Confident Communication and Language Foundation are separate Programs with independent Level state.
4. ProgramStage is derived from Program + Level; InstructionalBand is separately derived from Level.
5. One Toppi Level cycle contains 12 qualifying Service Units.
6. Normal Level advancement is deterministic and cannot be blocked by competency rank.
7. PRESENT and ABSENT consume once for a valid regular occurrence; Pause and shared non-delivery do not.
8. Same-week makeup never creates extra Service Unit consumption.
9. Unit 12 completion is followed by one qualifying operating week off before successor activation.
10. Level 10 completion completes the Program.
11. Enrollment, Level Package, and schedule placement remain separate canonical facts.
12. BO/Piner Space are shared surfaces, not domain authorities.
## Supersedes / superseded by

This ADR supersedes these ADR 0037 statements for child learner and Toppi design:

- `StudentProfile` being PINO House-only;
- a required separate `ToppiLearner` identity;
- Confident Communication / Language Foundation being ObservationFocus values rather than Programs;
- one shared Toppi Level ladder across both buyer-facing classes;
- evidence/ProgressionDecision gating normal Level advancement;
- the prohibition on shared child learner identity across PINO House and Toppi.

ADR 0037 remains authoritative for `pino-core` as umbrella modular monolith, future neutral Person identity, shared Pinoria, shared physical Visit/presence, Toppi bounded-domain ownership, TOS/BO surface boundaries, Lead-vs-Registration separation, and non-destructive evolution.

This ADR does not authorize production deployment by itself. Runtime work is governed by the registered `toppi-enrollment-management` feature spec and handoff.