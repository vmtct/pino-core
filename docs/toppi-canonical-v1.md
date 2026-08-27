# Toppi Canonical v1

Status: **PROPOSED**  
Canonical repository: `vmtct/pino-core`  
Architecture authority: ADR 0037 + ADR 0038

This document is the detailed business/canonical map for the Toppi bounded context inside the PINO umbrella.

It is intentionally docs-only. It does not authorize code, schema, migration, D1 mutation, or production rollout.

## 1. Purpose

Toppi must be able to operate coherently across:

- public Toppi web acquisition/conversion;
- TOS daily Staff operations;
- BO monitoring/intervention;
- Pinoria identity and Pinoria TV presence;
- future cross-sell with PINO House;
- rolling-admission Toppi learning and evidence-based progression.

The canonical model must keep Toppi learning truth inside Toppi while using Shared Platform for identity, household, Pinoria, venue, lead/customer relationship, and physical presence.

## 2. Domain boundary

```text
Shared Platform
├── Person
├── Household / HouseholdMember
├── ContactPoint / Consent
├── Venue
├── PinoriaSelf
├── Visit / Presence
├── ExpectedPresence projection
├── Lead
└── BrandRelationship

Toppi
├── ToppiLearner
├── ToppiProgram
├── ToppiOffering
├── ToppiClass
├── ToppiEnrollment
├── ObservationFocusAssignment
├── ToppiLevel
├── ToppiProgressionState
├── ToppiSession
├── ToppiRegistration
├── ToppiOpenStudio participation
├── ToppiAttendance
├── EvidenceFramework
├── EvidenceDimension
├── EvidenceObservation
├── ProgressionDecision
└── Specialty / prerequisite relationships

Surfaces
├── Toppi web/BFF
├── TOS
├── BO
└── Pinoria / Pinoria TV
```

The surfaces consume canonical state or submit authorized commands; they do not become domain owners.

## 3. Toppi primary learning model

Toppi has one primary learning journey:

```text
Toppi English
  ↓
ToppiLevel 1 → 2 → 3 → ... → 10
```

Instructional progression bands are derived from Level:

```text
Levels 1–5  = FOUNDATION / Nền tảng
Levels 6–10 = DEVELOPMENT / Phát triển
```

The buyer-facing evidence focuses are:

```text
CONFIDENT_COMMUNICATION
LANGUAGE_FOUNDATION
```

These are not level tracks or separate curricula.

```text
ToppiProgram
     │
     ├── one Level ladder 1–10
     │
     └── learner relationship
            └── ObservationFocusAssignment
```

## 4. Canonical entity map

| Entity / concept | Owner | Canonical meaning |
| --- | --- | --- |
| `Person` | Shared Platform | Neutral human identity across PINO umbrella. |
| `PinoriaSelf` | Shared Platform | One continuous Pinoria identity for the Person. |
| `Lead` | Shared Growth | Acquisition/commercial intent; may exist before child Person is resolved. |
| `ToppiLearner` | Toppi | Durable Toppi-specific learner profile linked to Person. |
| `ToppiProgram` | Toppi | Stable Toppi learning journey, initially Toppi English. |
| `ToppiOffering` | Toppi | Concrete joinable/sellable proposition of a Program. |
| `ToppiClass` | Toppi | Recurring operational learner group/slot; mixed levels allowed. |
| `ToppiEnrollment` | Toppi | Durable regular participation relationship and class placement. |
| `ObservationFocus` | Toppi | Evidence/reporting lens; not Program/Level. |
| `ObservationFocusAssignment` | Toppi | Effective-dated assignment of one focus to learner/enrollment context. |
| `ToppiLevel` | Toppi | Canonical 1–10 progression level definition. |
| `ToppiProgressionState` | Toppi | Current learner state in Level ladder, independent of Enrollment lifecycle. |
| `ToppiSession` | Toppi | Concrete dated Toppi learning occurrence. |
| `ToppiRegistration` | Toppi | Reservation/intent for a concrete Toppi participation opportunity. |
| Toppi Open Studio booking/participation | Toppi | One-off Toppi Open Studio participation authority. |
| `ToppiAttendance` | Toppi | Actual learner participation in a ToppiSession. |
| `EvidenceFramework` | Toppi | Stable evidence model for Toppi learning. |
| `EvidenceDimension` | Toppi | One observable skill/evidence dimension. |
| `EvidenceObservation` | Toppi | One actual observation with session/staff provenance. |
| `ProgressionDecision` | Toppi | Authority for initial placement or Level transition. |
| `Specialty` | Toppi | Rotating intensive/specialty experience in Toppi. |
| `SpecialtyPrerequisite` | Toppi | Explicit eligibility dependency for a Specialty. |
| `ExpectedPresence` | Shared projection | Normalized expected-today projection from Toppi/PINO House/Staff truth. |
| `Visit` | Shared Presence | Physical Venue presence interval, independent of Toppi Attendance. |

## 5. ToppiLearner lifecycle

### 5.1 Person may precede ToppiLearner

A Person may enter the PINO umbrella through:

- existing PINO House participation;
- a Toppi trial registration;
- Toppi Open Studio;
- Staff-created participant identity;
- another future PINO experience.

Toppi does not need to create a learner profile merely because a Lead exists.

### 5.2 When ToppiLearner becomes durable

A `ToppiLearner` is created when Toppi needs durable learner-domain history.

Canonical triggers are:

- durable Toppi Enrollment; or
- first qualifying Toppi Attendance where progression/evidence/history should persist.

The exact command/transaction behavior is deferred to implementation specification.

### 5.3 What ToppiLearner does not own

ToppiLearner does not own:

- phone/email/Zalo;
- parent/guardian contact identity;
- household;
- account credentials;
- Pinoria avatar;
- physical check-in state;
- current commercial Lead status.

Those remain Shared Platform facts.

## 6. Program, Offering, Class

### 6.1 ToppiProgram

Initial canonical Program:

```text
program: TOPPI_ENGLISH
journey: Levels 1–10
rollingAdmission: true
```

Program is stable curriculum/journey identity.

### 6.2 ToppiOffering

An Offering represents what is currently joinable/presented/sold.

Examples may include:

- regular Toppi learning subscription/package;
- a seasonal/intensive proposition;
- a public trial proposition;
- a Toppi Open Studio proposition.

An Offering can change marketing/commercial terms without changing learner progression identity.

### 6.3 ToppiClass

A Class is a recurring operational placement group.

Minimum business properties:

- Program;
- Venue;
- recurring schedule;
- active/effective dates;
- capacity;
- active/inactive status.

Mixed levels are explicitly allowed.

A ToppiClass is not named after ObservationFocus and is not a Level cohort.

## 7. Enrollment lifecycle

```text
ToppiLearner
   ↓
ToppiEnrollment
   ├── Program
   ├── current Class placement
   ├── effectiveFrom
   ├── effectiveUntil / status
   └── ObservationFocusAssignment(s)
```

Enrollment answers:

> Is this learner durably participating in regular Toppi learning, and in which operational class placement?

Enrollment does not answer:

> What level is the learner?

That belongs to ProgressionState.

### 7.1 Rolling admission

Enrollment may start on any valid effective date.

There is no requirement that a learner wait for a new term/cohort boundary.

### 7.2 Re-enrollment and continuity

Ending/restarting Enrollment must not reset:

- ToppiLearner identity;
- Level history;
- Evidence history;
- ProgressionState continuity.

### 7.3 Class transfer

Operational transfer between ToppiClasses changes placement, not Program identity or progression level.

The exact transfer transaction/capacity rule is deferred to a later runtime ADR.

## 8. Observation Focus

### 8.1 Current canonical values

```text
CONFIDENT_COMMUNICATION
LANGUAGE_FOUNDATION
```

Vietnamese public labels:

- Tự tin giao tiếp
- Vững nền ngôn ngữ

### 8.2 Meaning

ObservationFocus controls which evidence dimensions are emphasized in observation/reporting and parent-facing narrative.

It does not create:

- separate syllabus;
- separate Class topology;
- separate Level ladder;
- separate Program;
- separate learner identity.

### 8.3 Effective-dated assignment

A learner may change ObservationFocus over time.

Historical assignments remain explainable.

Changing focus does not reset progression.

## 9. Progression

### 9.1 ToppiLevel

Canonical levels are integers 1 through 10.

Each Level may later own descriptors/rubrics/prerequisites, but the identity is one shared ladder.

### 9.2 ProgressionBand

Band is derived:

```text
1–5  => FOUNDATION
6–10 => DEVELOPMENT
```

Band is not separately selected by family or Staff.

### 9.3 ToppiProgressionState

One learner/program progression state records current effective Level.

Conceptually:

```text
ToppiProgressionState
├── learner
├── program
├── currentLevel
├── currentBand (derived)
├── effectiveAt
└── latestProgressionDecisionRef
```

### 9.4 Initial placement

Initial placement is a canonical decision.

A public learner is not required to select a Level or pass a public test before trial.

Staff may observe and place the learner using evidence collected during trial/early participation.

### 9.5 ProgressionDecision

Only ProgressionDecision changes current Level.

Conceptual fields:

```text
ProgressionDecision
├── learner
├── program
├── decisionType: INITIAL_PLACEMENT | ADVANCE | ADJUST
├── fromLevel?
├── toLevel
├── evidenceSnapshotRef
├── decidedAt
├── decidedBy
└── rationale/provenance
```

EvidenceObservation alone does not directly mutate Level.

## 10. Evidence model

### 10.1 Framework

Toppi uses explicit evidence rather than a generic score.

```text
EvidenceFramework
  └── EvidenceDimension
        └── EvidenceObservation
```

### 10.2 Communication-oriented dimensions

Initial dimensions:

- `INITIATIVE`
- `RESPONSE`
- `INTERACTION`
- `EXPRESSION`

### 10.3 Language-foundation dimensions

Initial dimensions:

- `MEANING`
- `WORD_USE`
- `SENTENCE_BUILDING`
- `STRUCTURED_EXPRESSION`

The framework may grow, but dimensions remain Toppi-owned.

### 10.4 Observation provenance

Each EvidenceObservation should be explainable by:

- learner;
- dimension;
- ToppiSession;
- observer Staff identity;
- observedAt;
- qualitative/structured evidence payload;
- optional media/artifact reference;
- optional ObservationFocus context.

A later schema ADR will define payload shape and privacy rules.

### 10.5 Focus does not hide evidence

ObservationFocus changes emphasis, not eligibility to observe other dimensions.

The same Session may produce evidence in multiple dimensions.

## 11. Session and participation model

### 11.1 ToppiSession

A dated ToppiSession is the canonical delivery occurrence.

Examples:

- regular class occurrence;
- Open Studio activity occurrence;
- Specialty/intensive occurrence.

A trial participant may join an existing regular or Open Studio Session rather than requiring a special Trial Session type.

### 11.2 Participation basis

Why a Person is participating is represented separately from the Session.

Initial conceptual values:

```text
ENROLLED
TRIAL
OPEN_STUDIO
INVITED
SPECIALTY
```

This provenance is useful for TOS/BO and future settlement logic.

### 11.3 ToppiAttendance

Attendance records actual participation.

Conceptually:

```text
ToppiAttendance
├── session
├── person / learner
├── participationBasis
├── status
├── recordedAt
└── recordedBy / provenance
```

Exact Attendance states are deferred to runtime contract, but Attendance must remain distinct from Visit.

## 12. Lead and Registration flow

### 12.1 Lightweight web Lead

Current public Toppi trial form is intentionally lightweight.

A web Lead can exist with parent/contact and child-age intent before a child Person can be safely identified.

This is valid.

### 12.2 Before confirmed participation

Before a concrete Toppi trial/Open Studio participation is confirmed, Staff/system must gather enough participant identity to safely:

- resolve an existing Person; or
- create a new Person.

No silent merge based only on display name/phone is allowed.

### 12.3 ToppiRegistration

Registration is created when a concrete participation opportunity is reserved/confirmed.

Conceptually:

```text
ToppiRegistration
├── person
├── session / participation opportunity
├── participationBasis
├── status
├── source / campaign provenance
├── createdAt
└── optional Lead reference
```

Registration is Toppi domain state.

### 12.4 Example conversion flow

```text
Toppi web
  ↓
Shared Lead
  ↓
Staff follows up
  ↓
resolve/create Person
  ↓
ToppiRegistration(TRIAL)
  ↓
ExpectedPresence
  ↓
TOS check-in → shared Visit
  ↓
ToppiAttendance
  ↓
ToppiLearner + evidence
  ↓
optional ToppiEnrollment
```

## 13. Regular learner expected-today flow

```text
ToppiEnrollment
   ↓
ToppiClass recurring placement
   ↓
ToppiSession on date
   ↓
Toppi expected-participation producer
   ↓
ExpectedPresence
   ↓
TOS Today
   ↓
Check-in
   ↓
Shared Visit
   ↓
Pinoria TV
```

TOS does not need to know Toppi Enrollment/Class table internals to build the arrival list.

## 14. Open Studio flow

Toppi Open Studio is domain-native.

Known learner:

```text
Person / ToppiLearner
   ↓
Toppi Open Studio booking/registration
   ↓
ExpectedPresence
   ↓
Visit
   ↓
ToppiAttendance
   ↓
optional EvidenceObservation
```

First-time guest:

```text
Lead / public intake
   ↓
resolve/create Person
   ↓
ToppiRegistration(OPEN_STUDIO)
   ↓
ExpectedPresence
   ↓
Visit
   ↓
ToppiAttendance
   ↓
optional ToppiLearner creation if qualifying durable history is needed
```

Toppi Open Studio does not reuse PINO House Open Studio Pass/Service Unit authority by default.

## 15. Specialty / intensive model

Toppi supports rotating specialty/intensive experiences.

Conceptual model:

```text
Specialty
├── family/category
├── title
├── activeWindow
├── eligibility
└── prerequisites[]
```

A prerequisite may point to:

- minimum ToppiLevel;
- another Specialty completion;
- evidence condition;
- explicit Staff eligibility decision.

Specialty participation can produce EvidenceObservation.

Specialty completion does not automatically advance Level.

## 16. Shared ExpectedPresence contract

Toppi produces expected participation; Shared Platform normalizes it.

Minimum business fields:

```text
ExpectedPresence
├── personId
├── venueId
├── expectedFrom
├── expectedUntil
├── sourceDomain = TOPPI
├── sourceType
├── sourceRef
├── operationalContext
└── presentationContext? (safe only)
```

Toppi source types may later include:

```text
ENROLLMENT_SESSION
TRIAL_REGISTRATION
OPEN_STUDIO_REGISTRATION
SPECIALTY_REGISTRATION
INVITATION
```

The shared projection is derived/rebuildable.

Cancellation or transfer must be corrected in Toppi source authority rather than by editing ExpectedPresence directly.

## 17. TOS contract

TOS uses two layers.

### 17.1 Arrival layer

Shared projection:

```text
ExpectedPresence + active Visit
```

Used for:

- expected-today list;
- search/find participant;
- check-in/check-out;
- Pinoria arrival triggering;
- operational source context.

### 17.2 Toppi Session Ops layer

Toppi-specific projection for Staff delivering a Session.

May include:

- learner/person display identity;
- current ToppiLevel;
- current ObservationFocus;
- participation basis;
- Attendance status;
- evidence prompts/dimensions;
- recent evidence context appropriate to the operator.

TOS commands route to Toppi:

- record Attendance;
- submit EvidenceObservation;
- record/approve progression actions where permission allows;
- manage Toppi Registration/participation where permission allows.

TOS never writes Toppi tables directly.

## 18. BO contract

BO may compose cross-domain read models.

Initial useful Toppi projections:

```text
Acquisition
Lead → Registration → Visit → Attendance → Enrollment

Learners
active learners
level/band distribution
focus distribution
class placement

Delivery
sessions
expected vs checked-in vs attended
capacity/attendance patterns

Evidence
last evidence date
coverage by dimension
observation focus evidence freshness

Progression
initial placement
level changes
progression history

Cross-brand
Toppi Person also active in PINO House
PINO House Person showing Toppi interest
```

These are projections; their source facts remain Shared Platform or Toppi.

BO commands must call the canonical owner.

## 19. Toppi web/BFF contract

Toppi web owns:

- public content/UI;
- locale;
- SEO;
- UTM capture;
- client-side form behavior;
- redirects/confirmation UX;
- public transport/BFF concerns.

Target writes:

```text
web trial inquiry
  → Core Shared Lead

scheduled trial
  → Core ToppiRegistration
```

The current web-local `trial_leads` table is transitional.

It remains in place until a separate migration/cutover plan verifies:

- backfill;
- identity resolution;
- idempotency;
- no lost leads;
- staff notification/ops flow;
- rollback.

## 20. Pinoria contract

Pinoria identity is shared:

```text
Person
  ↓
PinoriaSelf
```

Toppi does not create a Toppi-specific avatar.

Pinoria TV consumes:

```text
active Visit
+ PinoriaSelf / Character
+ presentation-safe context
```

Presentation context may include a lightweight label such as Toppi or an activity name if approved safe.

Pinoria TV must not depend on:

- Toppi Level;
- Evidence;
- Enrollment;
- private Lead/Registration details;
- Attendance authority.

## 21. Cross-brand identity and cross-sell

A child already known to PINO House who enters Toppi uses the same Shared Person and PinoriaSelf.

Conceptually:

```text
Person per_X
├── PINO House StudentProfile / PinoLearner relation
├── ToppiLearner
└── PinoriaSelf
```

Shared Growth/BrandRelationship can project:

```text
PINO_HOUSE: ACTIVE
TOPPI: PROSPECT
```

or later:

```text
PINO_HOUSE: ACTIVE
TOPPI: ACTIVE
```

Toppi does not query PINO House tables directly to perform cross-sell.

## 22. Data ownership anti-patterns

The following are prohibited by Canonical v1:

- creating Toppi learners in `student_profiles` just to reuse PINO flows;
- storing Toppi progression inside PINO House learning-progress tables;
- using ObservationFocus as Program/Class identity;
- storing current Toppi Level only on Enrollment;
- letting Toppi web D1 remain long-term learner/progression authority;
- letting TOS own expected-today or Attendance truth;
- letting BO mutate domain tables;
- letting Pinoria become commercial/learning authority;
- creating a duplicate writable `expected_presence` source-of-truth table before a projection requirement proves it necessary;
- generic cross-domain education entities merely because names match.

## 23. Canonical lifecycle summary

### Acquisition → trial → conversion

```text
Lead
→ Person resolution
→ ToppiRegistration
→ ExpectedPresence
→ Visit
→ ToppiAttendance
→ ToppiLearner
→ EvidenceObservation
→ ToppiEnrollment
→ ToppiProgressionState
```

### Regular learning

```text
ToppiEnrollment
→ ToppiClass
→ ToppiSession
→ ExpectedPresence
→ Visit
→ ToppiAttendance
→ EvidenceObservation
→ ProgressionDecision
→ updated ToppiProgressionState
```

### Open Studio

```text
ToppiRegistration / booking
→ ExpectedPresence
→ Visit
→ ToppiAttendance
→ optional EvidenceObservation
```

### Pinoria

```text
Person
→ PinoriaSelf
→ active Visit
→ Pinoria TV projection
```

## 24. v1 implementation ordering after acceptance

No code starts from this document alone.

Recommended implementation-spec order:

1. Shared Person/Household/PinoriaSelf identity compatibility with current `StudentProfile`;
2. Toppi domain IDs and minimal persistence boundaries;
3. Toppi Program/Level/Progression/Evidence definitions;
4. Toppi Class/Session/Enrollment/Registration/Attendance lifecycle;
5. Shared ExpectedPresence contract + PINO House adapter;
6. Toppi ExpectedPresence producer;
7. TOS arrival + Toppi Session Ops contracts;
8. BO read projections;
9. Toppi web Lead/Registration cutover;
10. staging validation and only then production migration/release.

Each runtime/schema step requires a separately reviewed change slice.

## 25. Questions intentionally deferred

Canonical v1 intentionally does not yet decide:

- exact Toppi payment/subscription/unit model;
- exact attendance status enumeration;
- exact evidence payload/scoring/rubric schema;
- exact Session materialization algorithm;
- exact capacity/transfer policy;
- exact specialty commerce model;
- exact staff permissions for progression decisions;
- whether ExpectedPresence later needs persisted projection tables for latency/offline support.

These require business or operational evidence and should not be guessed merely for schema completeness.
