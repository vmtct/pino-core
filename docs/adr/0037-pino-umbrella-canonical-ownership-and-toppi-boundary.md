# ADR 0037: PINO umbrella canonical ownership and Toppi bounded context

## Status

Accepted

## Context

PINO remains the umbrella product and operating world. PINO House and Toppi are distinct experience domains inside that umbrella, while TOS, BO, public web surfaces, and Pinoria are shared product/operating surfaces.

Pinoria is a core belonging mechanic: one person should be able to retain one continuous Pinoria self across PINO House, Toppi, adult/community participation, and Staff contexts. TOS must support daily operations across domains, including a single "expected today" arrival flow. BO must monitor and intervene across domains without becoming a domain authority. Pinoria TV must project live House presence without owning attendance, enrollment, learner, or commercial truth.

Current Core boundaries were designed first around PINO House. In particular:

- `StudentProfile` is currently described by ADR 0029 as the canonical learner identity.
- `StudentVisit`, arrival projections, and Pinoria Character persistence are currently keyed by `student_profile_id`.
- `ExpectedRosterService` derives Session-level expected learners from PINO House Enrollment, Booking, Renewal Grace, and Registration state.
- the current Open Studio model belongs to the PINO House learner/commercial ontology even where earlier documents use the word "universal" to mean universal across PINO House product depths.

Those choices are sound for PINO House, but they must not become cross-brand ontology constraints for Toppi. Toppi needs its own learner, enrollment, progression, evidence, session, registration, Open Studio, and attendance semantics while still participating in shared identity, Pinoria, presence, TOS, BO, and acquisition flows.

The architecture therefore needs an explicit ownership agreement before Toppi canonical runtime work begins.

## Decision

### 1. `pino-core` is the canonical PINO umbrella modular monolith

`pino-core` remains the single canonical business/runtime repository for the PINO umbrella at this stage.

It contains:

1. shared PINO platform capabilities;
2. a PINO House bounded context;
3. a Toppi bounded context;
4. cross-domain read projections and orchestration contracts.

Repository co-location does not imply one generic education domain model. Cross-domain reuse must happen only through explicit shared contracts or orchestration boundaries.

### 2. Shared PINO platform ownership

The shared platform owns facts that remain the same person/world truth regardless of whether the person is participating in PINO House, Toppi, Staff, or another future PINO experience.

The shared platform owns, or is the target owner for:

- `Person`: neutral human identity;
- `Household` and `HouseholdMember`: family/buying-unit relationships;
- `ContactPoint` and contact/communication consent;
- authenticated account/principal linkage and Access Control identity where applicable;
- `StaffMember` / Workforce relationship where Staff operate across PINO surfaces and domains;
- `Venue` / Center identity and local-time boundary;
- `PinoriaSelf`: one continuous Pinoria identity for a Person;
- Pinoria Character configuration, cosmetic/inventory state, and presentation-safe identity derived from `PinoriaSelf`;
- physical House `Visit` / presence truth;
- arrival/departure presence events and read projections;
- cross-brand `Lead` / acquisition intent and `BrandRelationship` / customer-graph state, without replacing domain registration or enrollment;
- shared audit, canonical IDs, idempotency/receipts, and platform infrastructure.

A Person may simultaneously have multiple domain relationships and must not be duplicated merely because they participate in multiple experiences.

### 3. PINO House bounded-context ownership

PINO House retains ownership of its current learning/commercial ontology, including:

- the current `StudentProfile` as PINO House learner profile/identity for compatibility and PINO House semantics;
- `HouseMembership`;
- PINO House `PathProgram`, Specialty, Syllabus, Piano/Art content and progression;
- `Subscription`, Service Unit ledger, Pause, Renewal Grace, Specialty Entitlement;
- PINO House `Enrollment`;
- PINO House Running Class, Session, Booking, Registration, Attendance, Classroom Diary, and related participation semantics;
- PINO House Open Studio Pass/Claim/Listing/admission semantics;
- PINO House member-content and learning-progress rules.

`StudentProfile` is no longer to be interpreted as the umbrella/global Person identity. Existing production `student_profiles` and relationships remain valid PINO House state. A later additive identity evolution may link each relevant `StudentProfile` to a shared `Person`; this ADR does not authorize a destructive rename or migration.

### 4. Toppi bounded-context ownership

Toppi owns all facts describing how a person participates in and progresses through Toppi.

Toppi canonical concepts include, at minimum:

- `ToppiLearner`: Toppi-specific learner profile linked to shared `Person`;
- `ToppiProgram` / `ToppiOffering`;
- `ToppiEnrollment`;
- `ToppiSession` and Toppi delivery semantics;
- `ToppiRegistration` / `ToppiTrialParticipation` where needed;
- Toppi Open Studio participation/booking semantics;
- `ToppiAttendance`;
- `ToppiLevel` 1-10;
- `ToppiProgressionBand` (`foundation` for Levels 1-5, `development` for Levels 6-10);
- `ObservationFocus`;
- `EvidenceFramework`, `EvidenceDimension`, and `EvidenceObservation`;
- `ProgressionDecision`;
- Toppi Season, specialty/intensive window, and other Toppi-native experience concepts when introduced.

Toppi buyer-facing class lenses such as confident communication and strong language foundation are canonical `ObservationFocus` choices, not separate curricula, levels, or programs.

Toppi must not be forced into PINO House `PathProgram`, `Subscription`, Service Unit, Enrollment, Open Studio Pass, or progression semantics merely because similarly named concepts exist.

### 5. Shared identity rule

There is no umbrella `Student` entity.

The target identity shape is:

```text
Person
├── PinoriaSelf
├── PinoLearner / current StudentProfile compatibility
├── ToppiLearner
├── Staff relationship
└── Parent/guardian/household relationships
```

The same Person may hold any combination of these relationships.

An authenticated principal/account is not the Person itself. A learner profile is not the Person itself. A Staff record is not the Person itself.

### 6. Pinoria ownership rule

Pinoria is a shared PINO platform/world capability, not a PINO House learner feature.

Canonical Pinoria state belongs in Core and is anchored to shared identity. The separate `pinoria` repository, if used, is a client/rendering/product repository for avatar rendering, TV, avatar editor, animation, asset manifests, and presentation SDKs. It must not become a second canonical business authority.

Current `pinoria_characters.student_profile_id` and Pinoria House services remain compatibility implementation details until a separately approved additive migration re-anchors Pinoria to shared Person/PinoriaSelf identity.

There must be one continuous Pinoria self per Person, not separate Toppi/Piano/Art/Staff avatars.

### 7. Presence ownership rule

Physical presence is shared platform truth and is distinct from domain Attendance.

A `Visit` represents one physical presence interval at a Venue. One Visit may overlap multiple domain participations. Check-in does not create Attendance.

`ExpectedPresence` is initially a shared derived projection/contract, not necessarily a separately persisted canonical table.

Domain sources produce expected participation facts from their own authority:

```text
PINO House Enrollment / Booking / Registration ─┐
                                                ├─> ExpectedPresence projection
Toppi Enrollment / Open Studio / Registration ──┤
                                                │
Staff Shift ------------------------------------┘
```

The shared projection normalizes at least:

- `personId`;
- `venueId`;
- expected start/end window;
- source domain;
- source type;
- source reference;
- minimal presentation/operational context.

Cancellation, transfer, booking, enrollment, and registration truth remain in the producing domain. Shared Presence must not become a duplicate writable participation system.

### 8. TOS role

TOS remains the Staff daily-operations surface.

TOS may:

- consume shared "expected today" / active presence projections;
- perform authorized check-in/check-out commands;
- consume domain-specific operational projections when a task genuinely requires domain context;
- submit domain commands through Core contracts.

TOS must not own canonical learner, enrollment, attendance, Pinoria, or commercial state, and must not query domain tables directly.

The daily arrival experience should converge on shared `ExpectedPresence + Visit`, so TOS does not need to encode every future PINO House or Toppi participation source.

### 9. BO role

BO remains the Founder/back-office monitoring and intervention surface.

BO consumes Core-owned projections and submits authorized Core commands. It may compose cross-domain views, including household/customer graph, Toppi, PINO House, Staff, and presence state, but a BO read model is never canonical merely because it combines them.

BO must not become a second write authority or directly mutate Core D1 tables.

### 10. Toppi web/BFF role

The `toppi` repository remains a public web/BFF/conversion surface.

It may own:

- page/UI composition;
- locale;
- UTM/tracking capture;
- web-specific validation/composition;
- redirects and confirmation UX;
- public transport/BFF adapters.

Canonical Toppi learner, enrollment, progression, evidence, registration, and shared identity/growth facts must live in `pino-core` once those capabilities are migrated.

Existing Toppi launch D1 tables such as web trial lead storage remain transitional until a separately reviewed cutover/backfill plan moves their authority to Core.

### 11. Pinoria TV role

Pinoria TV is a read-only projection client.

It consumes presentation-safe shared presence and Pinoria state, preferably through ordered events plus snapshot reconciliation. TV does not own or infer Enrollment, Attendance, Registration, learner progression, or identity authority.

TV outages or stale projections must not corrupt canonical Presence or Pinoria state.

### 12. Lead and Registration are different facts

A shared `Lead` captures commercial/acquisition intent and cross-brand relationship context.

A domain `Registration` captures intent or reservation to participate in a specific domain experience.

A Toppi trial or PINO House Open Studio acquisition may eventually create/link both facts, but neither replaces the other. Identity resolution may link a Lead or Registration to an existing Person/Household without rewriting domain participation history.

### 13. Open Studio is not automatically cross-domain canonical

PINO House Open Studio and Toppi Open Studio may share product language and may both contribute to ExpectedPresence, but their eligibility, pass/booking, learning, and settlement semantics are domain-owned unless a later ADR proves a truly identical shared invariant.

The word "universal" in ADR 0029's Open Studio section is therefore scoped to the PINO House product-depth model described there; it does not make that Open Studio ontology mandatory for Toppi.

## Rationale

This keeps one canonical PINO umbrella runtime while preserving domain autonomy.

It avoids premature service extraction and distributed transactions around Person, Visit, Pinoria, and TOS arrival flows. It also avoids the opposite failure mode: forcing Toppi into PINO House learner, subscription, enrollment, Open Studio, and progression semantics just because the domains share a repository.

The design reuses the strongest parts of the existing Core architecture:

- modular-monolith boundaries;
- explicit application contracts;
- canonical IDs;
- D1 transaction boundaries;
- audit/idempotency;
- separation of Visit from Attendance;
- derived expected-roster projections;
- Pinoria ordered event + snapshot projection pattern.

It generalizes ownership only where the business invariant is truly umbrella-wide.

## Alternatives considered

### Separate `toppi-core` immediately

Rejected for now. Toppi would immediately need service-to-service identity, presence, Pinoria, TOS, BO, and customer-graph synchronization even though those capabilities share one PINO umbrella and benefit from one transaction boundary.

Toppi remains a strict bounded context so future extraction is still possible when organizational/deployment/scale requirements justify it.

### Move universal state to the `pinoria` repository

Rejected. Pinoria is the strongest shared product/world layer but is not the correct owner for household, contact, lead, access, Staff, venue, or all business identity. Making the renderer/product repository canonical would create a second business authority and invert dependencies.

### Keep `StudentProfile` as global identity

Rejected for umbrella scope. It would force Toppi learners, Staff, adults, and future participants into a PINO House learner ontology and would prevent one neutral Person from having multiple domain roles.

### Create one generic Education domain

Rejected. Generic `Learner`, `Level`, `Progress`, `Enrollment`, `Class`, or `OpenStudio` abstractions would erase materially different PINO House and Toppi invariants and constrain future product evolution.

### Persist a universal `expected_presences` table immediately

Not selected by this ADR. Existing expected-roster behavior is already derivable from domain source truth. A shared projection contract should be defined first. Persistence may be introduced later only if latency/offline/reconciliation requirements justify it, with a clear projection rebuild strategy.

## Consequences

- `pino-core` documentation and future module ownership must distinguish Shared Platform, PINO House, and Toppi bounded contexts.
- Existing PINO House runtime continues to operate; this ADR does not authorize destructive schema changes.
- Current StudentProfile-keyed Visit/Pinoria implementation requires an additive compatibility/evolution plan before Toppi or Staff can become first-class shared-presence/Pinoria identities.
- Toppi canonical implementation must begin inside a dedicated bounded context and must not write canonical state in the Toppi web repo.
- TOS arrival flows should evolve from PINO-only ExpectedRoster inputs toward a shared ExpectedPresence projection with multiple domain producers.
- BO cross-domain views are projections and cannot become canonical write models.
- Cross-domain contracts must carry stable canonical IDs and provenance (`sourceDomain`, `sourceType`, `sourceRef`) rather than direct foreign-table coupling.
- Future extraction of Toppi or Shared Platform into another runtime is allowed, but only after the bounded context and contract are stable enough that extraction does not require semantic redesign.

## Invariants

1. PINO remains the umbrella canonical world; `pino-core` is the canonical business/runtime repository until superseded.
2. Repository co-location never authorizes cross-module table access or genericization of domain semantics.
3. One Person may have PINO House learner, Toppi learner, Staff, parent/guardian, and community relationships simultaneously.
4. There is one continuous Pinoria self per Person.
5. PINO House learning/commercial truth and Toppi learning/commercial truth remain separately owned.
6. `StudentProfile` must not be used as the umbrella Person identity for new cross-domain design.
7. Visit/presence is not Attendance; check-in never implicitly creates domain Attendance.
8. ExpectedPresence is a shared projection from domain authority, not a replacement write authority for Enrollment/Booking/Registration/Shift state.
9. TOS and BO are application surfaces, not canonical domain owners.
10. Toppi web/BFF is not canonical Toppi business authority.
11. Pinoria TV is read-only and presentation-safe.
12. Lead is not Registration; domain Registration is not cross-brand Customer identity.
13. Toppi ObservationFocus is not a separate curriculum/program/level.
14. Existing production PINO House state must be preserved by additive identity evolution unless a later separately authorized migration explicitly proves otherwise.

## Migration / rollout

This ADR authorizes documentation/governance only. It does not authorize runtime code, D1 migration, data mutation, production deployment, or cross-repository behavior changes.

After acceptance, implementation should proceed in separately reviewed slices:

1. define the shared Person/Household/PinoriaSelf/Presence contracts and compatibility mapping from current PINO House StudentProfile;
2. define the Toppi canonical domain model and command/read contracts;
3. define the shared ExpectedPresence projection contract and adapt the current PINO ExpectedRoster producer without changing PINO House source authority;
4. add the Toppi expected-participation producer;
5. move Toppi web canonical writes behind Core contracts with an explicit trial-lead/backfill cutover;
6. expose TOS/BO/Pinoria projections and commands through existing Core surface boundaries;
7. only then consider additive schema migrations and production rollout.

Every runtime/schema slice requires its own ADR/spec where needed, CI, staging verification, migration safety review, and production authorization.

## Supersedes / superseded by

Later ADR 0039 supersedes section 13 only for the proven shared child Open Studio discovery invariant across PINO House and Toppi. Toppi paid-learning, enrollment, progression, recurring delivery, and commercial semantics remain domain-owned as defined here and refined by ADR 0038.


This ADR does not replace ADR 0029's PINO House learner/delivery ontology. It narrows its scope for the PINO umbrella:

- ADR 0029 `StudentProfile` remains the PINO House learner identity/profile, but is no longer the umbrella/global Person identity.
- ADR 0029 Open Studio "universal" scope is clarified as universal across the PINO House product-depth model, not mandatory cross-domain Toppi ontology.
- ADR 0029 Visit-vs-Attendance separation remains fully preserved.

This ADR extends ADR 0036 by defining Pinoria as shared umbrella identity/presence capability rather than a StudentProfile-only long-term model. ADR 0036's current StudentProfile-keyed implementation remains valid compatibility runtime until a later additive migration is approved.
