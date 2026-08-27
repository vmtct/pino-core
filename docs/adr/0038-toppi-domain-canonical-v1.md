# ADR 0038: Toppi domain canonical v1

## Status

Proposed

## Context

ADR 0037 establishes `pino-core` as the canonical PINO umbrella modular monolith and separates Shared Platform, PINO House, and Toppi bounded contexts.

Toppi now needs an explicit business ontology before any runtime implementation begins. The model must support four surfaces without making any of them canonical owners:

- Toppi public web/BFF for acquisition and conversion;
- TOS for daily Staff operations and expected-today/check-in flows;
- BO for cross-domain monitoring and authorized intervention;
- Pinoria / Pinoria TV for one continuous self and live physical-presence projection.

Toppi is a rolling-admission English learning experience for children. It has one shared 10-Level Journey, two instructional progression bands, buyer-facing observation focuses, evidence-based progression, regular class participation, Open Studio, trial/registration flows, rotating specialty/intensive experiences, and future cross-sell with other PINO domains.

The following business facts are already accepted and must be preserved:

- `Person`, `Household`, `PinoriaSelf`, physical `Visit`, Venue, Lead, and umbrella relationship facts are Shared Platform concerns;
- Toppi learner, participation, pedagogy, progression, evidence, and Toppi Open Studio semantics are Toppi-owned;
- `StudentProfile` is PINO House-specific compatibility state and must not be required for a Toppi participant;
- `ExpectedPresence` is a shared derived projection fed by domain source truth, not a second writable participation authority;
- Visit/check-in is not domain Attendance;
- TOS, BO, Toppi web, and Pinoria clients are surfaces/projections rather than canonical owners.

This ADR defines the minimum Toppi canonical model, lifecycle, and cross-surface contracts required before code or schema work.

## Decision

### 1. Toppi is one bounded context with one primary program journey

Toppi owns one primary canonical learning program, initially `Toppi English`.

A buyer-facing class lens does not create a separate Program, curriculum, journey, or level ladder.

The canonical learning progression is:

```text
ToppiProgram
  └── ToppiLevel 1..10
        ├── Levels 1..5  => ProgressionBand: FOUNDATION
        └── Levels 6..10 => ProgressionBand: DEVELOPMENT
```

The current buyer-facing focuses are:

- `CONFIDENT_COMMUNICATION` / Tự tin giao tiếp;
- `LANGUAGE_FOUNDATION` / Vững nền ngôn ngữ.

They are canonical `ObservationFocus` values: evidence/observation lenses attached to a learner participation relationship, not separate Programs.

Internal teaching orchestration such as A/B/C blocks is not learner, enrollment, level, or shared-presence canonical state.

### 2. ToppiLearner is a domain profile linked to shared Person

`ToppiLearner` represents the durable Toppi-specific learner relationship/profile.

It must reference one Shared Platform `Person`.

`ToppiLearner` does not duplicate umbrella identity, household, contact, authenticated account, or Pinoria state.

A Person may exist and participate in a Toppi trial or Open Studio before a durable ToppiLearner profile is required.

A ToppiLearner is created when Toppi needs durable learner-domain state, at the latest when either:

- a durable Toppi Enrollment is established; or
- the Person completes a qualifying Toppi Attendance for which Toppi learning history/evidence should persist.

Lead submission alone does not create ToppiLearner.

### 3. ToppiProgram and ToppiOffering are distinct

`ToppiProgram` describes the stable learning program/journey.

`ToppiOffering` describes a concrete sellable/joinable delivery proposition for that Program, including applicable venue, date/effective window, commercial/public label, and availability state.

ObservationFocus is not an Offering.

A future specialty/intensive may be represented as a Toppi-native Offering or Specialty attached to the same Program without creating a second 10-Level Journey.

### 4. ToppiClass is the recurring operational group

`ToppiClass` is a Toppi-owned recurring operational group/slot used to place regularly enrolled learners.

It owns or references:

- ToppiProgram;
- Venue;
- recurring schedule/slot information;
- operational capacity;
- lifecycle/status.

It is not a curriculum or level cohort. A ToppiClass may contain learners at different ToppiLevels because rolling admission and mixed progression are allowed.

A level change does not require moving to a different ToppiClass unless an operational decision separately does so.

### 5. ToppiEnrollment is the durable regular-participation relationship

`ToppiEnrollment` links one ToppiLearner to one ToppiProgram and one current ToppiClass placement for an effective date range.

ToppiEnrollment owns regular-participation truth, not learning level truth.

The Enrollment does not own the learner's historical/current progression level; that belongs to `ToppiProgressionState`.

The buyer/evidence lens is represented by an effective `ObservationFocusAssignment` associated with the Enrollment/learner participation relationship so the family focus may change without changing Program or progression history.

Rolling admission is canonical: an Enrollment may start on any valid effective date. No term/cohort boundary is required for learner identity or progression continuity.

### 6. ToppiProgressionState is separate from Enrollment

`ToppiProgressionState` represents the learner's current state in the Toppi 10-Level Journey for a ToppiProgram.

It includes at minimum:

- ToppiLearner;
- ToppiProgram;
- current ToppiLevel;
- current ProgressionBand derived from level;
- effective timestamp/date;
- reference to the latest accepted ProgressionDecision when applicable.

Renewal, transfer, pause, re-enrollment, or ObservationFocus change must not silently reset Toppi progression.

### 7. ToppiSession is a dated Toppi delivery occurrence

`ToppiSession` is a concrete dated Toppi learning occurrence.

It references:

- ToppiProgram;
- Venue;
- scheduled start/end;
- an operational source such as ToppiClass or Toppi Open Studio/Specialty activity;
- lifecycle/status;
- presentation-safe activity context where needed.

Regular class Sessions may be materialized/derived from ToppiClass recurring intent by a later implementation ADR.

ToppiSession is Toppi-owned. It must not reuse PINO House Session authority merely because both have dates and attendance.

### 8. Participation reason is separate from Session type

Toppi distinguishes why a Person is expected/allowed to participate from what the Session itself is.

Initial participation bases may include:

- `ENROLLED`;
- `TRIAL`;
- `OPEN_STUDIO`;
- `INVITED`;
- `SPECIALTY`.

A trial learner may participate in a normal regular-class Session; therefore `TRIAL` is not necessarily a separate Session type.

### 9. Lead, ToppiRegistration, and ToppiEnrollment are different facts

Shared `Lead` captures acquisition/commercial intent.

`ToppiRegistration` captures a Toppi-specific intent/reservation for a concrete participation opportunity, such as a scheduled trial or guest/Open Studio participation.

`ToppiEnrollment` captures durable regular participation.

The lifecycle may be:

```text
Toppi web inquiry
   ↓
Shared Lead
   ↓ Staff follow-up / identity resolution
Shared Person
   ↓
ToppiRegistration
   ↓
ExpectedPresence
   ↓
Visit + ToppiAttendance
   ↓
ToppiLearner (if first qualifying learning participation)
   ↓
optional ToppiEnrollment
```

A Lead may exist without Registration. A Registration may exist without Enrollment. Attendance does not automatically imply paid Enrollment.

### 10. Confirmed expected participation requires resolvable Person identity

A public web inquiry may initially lack enough child identity information to create a Person safely.

Before a Toppi participation is confirmed into the shared `ExpectedPresence` pipeline, Toppi operations must have enough participant identity to link or create the correct Shared Platform Person without unsafe silent merging.

This preserves one-Person/one-PinoriaSelf semantics while allowing lightweight public lead capture.

### 11. Toppi Open Studio remains Toppi-native

Toppi Open Studio is not implemented by reusing PINO House Open Studio entitlement/settlement authority.

Toppi owns its own Open Studio eligibility, booking/registration, activity, learning, and participation rules.

For ExpectedPresence purposes, a confirmed Toppi Open Studio participation simply produces the same shared normalized expected-presence contract as other Toppi participation sources.

Known learners and first-time guests may have different Toppi Open Studio reservation flows, but both must converge on Shared Person before confirmed physical expected presence.

### 12. ToppiAttendance is actual Toppi participation truth

`ToppiAttendance` is Toppi-owned actual participation in one ToppiSession by one Person/ToppiLearner.

Attendance is separate from physical Visit.

Check-in may open a shared Visit without creating ToppiAttendance. Attendance is submitted/derived only by the Toppi delivery workflow under a later implementation contract.

One shared Visit may overlap multiple Toppi or PINO House participations.

### 13. Evidence is explicit and multi-dimensional

Toppi progression evidence is represented by explicit domain concepts:

```text
EvidenceFramework
  └── EvidenceDimension
        └── EvidenceObservation
```

Initial communication-oriented dimensions include:

- initiative;
- response;
- interaction;
- expression.

Initial language-foundation dimensions include:

- meaning;
- word use;
- sentence building;
- structured expression.

ObservationFocus determines which evidence is emphasized for the family/learner relationship; it does not create a separate evidence universe or prevent other dimensions from being observed.

EvidenceObservation should retain provenance to the observing Staff actor, ToppiSession, dimension, occurrence time, and evidence artifact/reference where applicable.

There is no cross-domain generic learning score.

### 14. ProgressionDecision is the authority for level change

A learner moves between ToppiLevels only through a canonical `ProgressionDecision`.

A ProgressionDecision includes at minimum:

- ToppiLearner;
- ToppiProgram;
- fromLevel;
- toLevel;
- evidence snapshot/reference;
- decidedAt;
- decidedBy;
- reason/notes or policy provenance as later specified.

Evidence observations do not independently mutate current level.

The current `ToppiProgressionState` is updated only as the result of an accepted ProgressionDecision or initial placement decision.

### 15. Initial placement is a progression decision, not a separate test product

Rolling admission does not require a public prerequisite test before joining.

When an initial level must be assigned, Toppi records an initial placement/progression decision using available evidence/observation. The public web must not require users to choose their own Level before trial/registration.

### 16. ObservationFocus may change without curriculum change

`ObservationFocusAssignment` is effective-dated.

Changing from Confident Communication to Language Foundation, or vice versa:

- does not create a new ToppiProgram;
- does not reset ToppiLevel;
- does not require a new curriculum;
- changes which evidence lens is emphasized in reporting/observation.

Historical assignments remain explainable.

### 17. Specialty/intensive experiences are Toppi-native and may have prerequisites

Toppi may introduce rotating specialty/intensive experiences, including prerequisite chains.

A Specialty is domain-owned and may define eligibility based on ToppiLevel, prior Specialty completion, evidence, or explicit prerequisite relationships.

Specialty completion does not automatically change ToppiLevel unless a ProgressionDecision separately does so.

Specialty participation contributes to ExpectedPresence and may contribute EvidenceObservation.

### 18. ExpectedPresence is the operational handoff to TOS

Toppi does not expose its Enrollment, Registration, Open Studio, or Specialty tables directly to TOS.

A Toppi expected-participation producer derives normalized Shared Platform `ExpectedPresence` entries from Toppi source truth.

The contract must preserve:

- Person reference;
- Venue;
- expected start/end;
- sourceDomain = `TOPPI`;
- sourceType;
- sourceRef;
- presentation/operational context needed by TOS;
- provenance sufficient to route corrections to the Toppi domain.

TOS can therefore render one expected-today list alongside PINO House and Staff sources without encoding Toppi internals.

### 19. TOS gets two kinds of Toppi projections

TOS may consume:

1. shared `ExpectedPresence` / active Visit projection for arrival/check-in;
2. a Toppi-specific Session Ops projection for learning operations.

The Toppi Session Ops projection may expose operationally necessary fields such as learner display identity, current level, active ObservationFocus, attendance state, and evidence prompts, subject to permission/privacy rules.

TOS commands such as Toppi Attendance or Evidence submission route to the Toppi bounded context; TOS does not own those records.

### 20. BO receives cross-domain projections, not ownership

BO may compose:

- Shared Person/Household/BrandRelationship;
- Toppi Lead/Registration funnel projections;
- Toppi Enrollment and active learner counts;
- current Level/Band distribution;
- ObservationFocus distribution;
- Evidence freshness/completeness;
- ProgressionDecision history;
- Toppi Session/Attendance/expected-vs-actual presence;
- cross-brand participation with PINO House.

BO interventions must call the owning domain command. BO read models are rebuildable projections and are not canonical state.

### 21. Toppi web remains acquisition/BFF surface

Toppi web may capture lightweight inquiry data and UTM context.

The target authoritative flow is:

```text
Toppi web/BFF
  → Shared Lead command
  → Toppi registration/trial command when participation is actually scheduled
```

Web-local `trial_leads` is transitional launch storage only until an explicit cutover/backfill ADR is approved.

Toppi web must not become the authority for ToppiLearner, Enrollment, Level, Evidence, Attendance, or ProgressionDecision.

### 22. Pinoria consumes shared Person/Visit, not Toppi learner internals

A Toppi participant's Pinoria identity is their shared `PinoriaSelf`.

Pinoria TV consumes active Visit/presence plus presentation-safe Pinoria state and optional presentation-safe context such as `TOPPI` or activity label.

Pinoria TV does not read Toppi Level, Evidence, Registration, Enrollment, or Attendance unless a later explicit presentation contract allows a safe projection.

A learner crossing between Toppi and PINO House retains the same Person and PinoriaSelf.

### 23. Commercial semantics not yet proven are intentionally deferred

This ADR does not define a generic Toppi Subscription, payment-unit ledger, or entitlement model merely by analogy with PINO House.

`ToppiOffering` and `ToppiEnrollment` are sufficient business concepts for v1 canonical learning/operations design. Purchase/payment/subscription semantics require a later commerce ADR after the actual Toppi commercial model is fixed.

No PINO House `Subscription` or Service Unit concept is reused by default.

## Rationale

This ontology is the smallest model that lets Toppi operate coherently across web acquisition, TOS daily operations, BO monitoring, and Pinoria belonging while keeping each business fact in one owner.

It preserves rolling admission, one shared 10-Level journey, buyer-facing evidence lenses, and evidence-based progression without importing PINO House commercial/delivery semantics.

The model also makes the arrival pipeline simple: Toppi owns participation intent; Shared Platform owns identity and physical presence; TOS consumes normalized expected presence; Pinoria renders shared presence.

## Alternatives considered

### Reuse PINO House StudentProfile, Enrollment, Session, and Open Studio

Rejected. It would make Toppi dependent on PINO House learner/commercial semantics and block independent growth of Toppi pedagogy, rolling admission, and evidence model.

### Put Toppi canonical state in the `toppi` web repository

Rejected. The web repo is a surface/BFF and would become a second business authority, making TOS/BO/Pinoria integration dependent on website storage.

### Create a generic cross-domain education model

Rejected. Generic Student/Enrollment/Session/Progress/Level abstractions would erase important domain invariants and create coupling without proven identical semantics.

### Create ToppiLearner at first web lead

Rejected. Lightweight web inquiry may not have enough child identity information and must not manufacture/merge Person records unsafely.

### Make ObservationFocus the class/program identity

Rejected. The two buyer-facing focuses share one curriculum and progression system; they are evidence lenses, not distinct programs.

### Store current Level on Enrollment

Rejected. Progression must survive renewal, class transfer, focus changes, and temporary commercial/participation changes.

## Consequences

- Toppi runtime implementation must begin in a dedicated Toppi bounded context inside `pino-core`.
- Shared Person/Household compatibility work must precede first-class Toppi ExpectedPresence/Pinoria integration.
- Toppi needs a recurring operational `ToppiClass` and dated `ToppiSession` model rather than treating buyer-facing focus as a class identity.
- Toppi web trial lead storage remains transitional until a separate cutover plan exists.
- TOS must eventually consume shared ExpectedPresence plus a Toppi-specific Session Ops projection.
- BO must consume rebuildable projections and route commands to Toppi/Shared owners.
- Pinoria integration remains based on Shared Person/Visit/PinoriaSelf.
- Commerce remains intentionally underspecified until the actual Toppi payment/subscription product is fixed.

## Invariants

1. Toppi has one shared 10-Level Journey.
2. Levels 1-5 are Foundation; Levels 6-10 are Development.
3. Buyer-facing Confident Communication and Language Foundation are ObservationFocus values, not separate Programs or curricula.
4. Rolling admission is supported; Enrollment may start at any valid effective date.
5. ToppiClass is an operational group and may contain mixed ToppiLevels.
6. Toppi progression state is not owned by Enrollment.
7. Level changes require ProgressionDecision authority.
8. Evidence is explicit, multi-dimensional, and Toppi-owned; there is no generic cross-domain score.
9. Lead, Registration, Enrollment, Attendance, and Visit remain distinct facts.
10. Confirmed ExpectedPresence must resolve to Shared Person identity; lightweight Lead capture may precede that resolution.
11. Visit/check-in is not ToppiAttendance.
12. Toppi Open Studio remains Toppi-native unless a later ADR proves a shared invariant.
13. Toppi participation sources normalize into Shared ExpectedPresence rather than teaching TOS Toppi table semantics.
14. TOS, BO, Toppi web, and Pinoria TV are not canonical business owners.
15. One Person keeps one PinoriaSelf across Toppi, PINO House, Staff, and future PINO experiences.
16. Toppi commercial semantics must not reuse PINO House Subscription/Service Units without a new accepted ADR.

## Migration / rollout

This ADR authorizes governance only. It does not authorize runtime code, schema, D1 migration, production data mutation, deployment, or cross-repository cutover.

After acceptance, the recommended docs/spec sequence is:

1. Shared Person/Household/PinoriaSelf compatibility contract;
2. Toppi canonical entity lifecycle/specification;
3. Shared ExpectedPresence contract and PINO House compatibility adapter;
4. Toppi expected-participation producer specification;
5. Toppi TOS Session Ops contract;
6. BO Toppi read-projection contract;
7. Toppi web Lead/Registration cutover/backfill contract;
8. only then additive runtime/schema implementation slices.

## Supersedes / superseded by

This ADR is subordinate to and specializes ADR 0037 for the Toppi bounded context.

It does not supersede ADR 0029 for PINO House. It prevents ADR 0029's PINO House learner/delivery ontology from being interpreted as Toppi authority.
