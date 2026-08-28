# PINO Canonical Ownership Agreement v1

Status: **ACCEPTED**  
Canonical repository: `vmtct/pino-core`  
Architecture authority: ADR 0037 + ADR 0038

This document is the business ownership map for the PINO umbrella. It defines which bounded context owns each canonical fact and how TOS, BO, public web, and Pinoria consume those facts.

It is intentionally a business/canonical agreement only. It does not authorize runtime code, schema migration, data mutation, or production deployment.

> **ADR 0038 amendment (2026-08-28):** for child learner and Toppi design, `StudentProfile` is the shared child learner identity across PINO House and Toppi; Toppi does not require a separate `ToppiLearner` identity. Confident Communication and Language Foundation are separate Toppi Programs with independent Levels 1–10. One Level is a deterministic 12-Service-Unit cycle and normal advancement is not competency-gated. Where sections below still contain the superseded ADR 0037 Toppi assumptions, ADR 0038 takes precedence until this map is fully consolidated.
## 1. Umbrella model

```text
PINO umbrella
│
├── Shared Platform
│   ├── Identity / Household
│   ├── Access / Workforce
│   ├── Venue
│   ├── Pinoria
│   ├── Presence
│   ├── Growth / Relationship
│   └── Audit / platform infrastructure
│
├── PINO House bounded context
│   ├── Piano / Art / Little Piner
│   ├── Membership / Subscription
│   ├── Enrollment / Delivery
│   ├── PINO House Open Studio
│   └── PINO House learning progression
│
├── Toppi bounded context
│   ├── Learner / Program / Enrollment
│   ├── Session / Attendance
│   ├── Toppi Open Studio / Registration
│   ├── Level / Observation Focus
│   └── Evidence / Progression
│
└── Surfaces / projections
    ├── TOS
    ├── BO
    ├── public PINO web
    ├── Toppi web/BFF
    └── Pinoria clients / TV
```

Shared Platform, PINO House, and Toppi may live in one `pino-core` runtime while remaining strict bounded contexts.

## 2. Ownership test

Use this test before introducing any new canonical entity:

- If the fact answers **who this person is in the PINO umbrella, who they are related to, where they are physically present, or who they are in Pinoria**, it belongs to Shared Platform.
- If the fact answers **how this person participates, learns, progresses, settles, or is entitled inside PINO House**, it belongs to PINO House.
- If the fact answers **how this person participates, learns, progresses, or is assessed inside Toppi**, it belongs to Toppi.
- If the fact exists only to render, monitor, compose, or operate another domain's truth, it is a surface/projection and is not canonical merely because users see it.

## 3. Canonical ownership matrix

| Concept | Canonical owner | Agreement |
| --- | --- | --- |
| `Person` | Shared Platform | One neutral human identity across all PINO domains and roles. |
| `Household` | Shared Platform | Family/buying-unit identity. Not equivalent to PINO House Membership. |
| `HouseholdMember` / guardian relationship | Shared Platform | Person-to-household relationship and role. |
| `ContactPoint` | Shared Platform | Phone/email/Zalo/contact identity. Account credential is separate. |
| Contact/communication consent | Shared Platform | Consent is not owned by a marketing surface. |
| authenticated account/principal | Shared Platform / Access | Authentication identity is not Person, learner, Membership, or Staff record. |
| Staff relationship | Shared Platform / Workforce | Staff may operate across PINO House and Toppi. |
| `Venue` / current Center | Shared Platform | Physical venue/local-time identity shared by domain experiences. |
| `PinoriaSelf` | Shared Platform / Pinoria | One continuous world identity per Person. |
| Pinoria Character / cosmetic / inventory state | Shared Platform / Pinoria | Belongs to the Pinoria Self, not a subject/program. |
| `Visit` | Shared Platform / Presence | One physical venue-presence interval. |
| Arrival / Departure event | Shared Platform / Presence | Physical presence event; not Attendance. |
| `ExpectedPresence` | Shared projection contract | Derived from domain/Staff source truth; not initially a duplicate writable participation table. |
| `Lead` | Shared Growth | Cross-brand commercial/acquisition intent. Not Registration. |
| `BrandRelationship` / customer graph | Shared Growth | Cross-brand relationship state/projection; never replaces domain enrollment/participation. |
| current `StudentProfile` | PINO House | Existing PINO House learner profile/compatibility identity. Must not become new umbrella Person identity. |
| `HouseMembership` | PINO House | Durable relationship between learner and PINO House. Not Household. |
| PINO House `PathProgram` / Specialty / Syllabus | PINO House | PINO House learning catalog. |
| PINO House `Subscription` / Service Unit / Pause / Renewal Grace | PINO House | PINO House commercial learning semantics. |
| PINO House `Enrollment` | PINO House | Recurring seat/participation authority. |
| PINO House `RunningClass` / `Session` | PINO House | PINO House delivery topology. |
| PINO House `Booking` / `Registration` | PINO House | PINO House participation intent/reservation. |
| PINO House `Attendance` / Classroom Diary | PINO House | Actual PINO House learning-delivery truth. |
| PINO House Open Studio | PINO House | Pass/claim/listing/admission/settlement semantics are PINO House-owned. |
| PINO House Piano/Art progression | PINO House | Domain-native learning truth; never generalized for Toppi. |
| `ToppiLearner` | Toppi | Toppi-specific learner profile linked to Person. |
| `ToppiProgram` / `ToppiOffering` | Toppi | Toppi product/learning program semantics. |
| `ToppiEnrollment` | Toppi | Toppi participation/enrollment semantics. |
| `ToppiSession` | Toppi | Toppi delivery occurrence semantics. |
| `ToppiRegistration` / trial participation | Toppi | Intent/reservation to join a Toppi experience. Not shared Lead. |
| Toppi Open Studio | Toppi | Toppi-native Open Studio booking/participation semantics. |
| `ToppiAttendance` | Toppi | Actual Toppi learning-participation truth. |
| `ToppiLevel` 1-10 | Toppi | One shared Toppi Journey progression. |
| `ToppiProgressionBand` | Toppi | `foundation` Levels 1-5; `development` Levels 6-10. |
| `ObservationFocus` | Toppi | Buyer/evidence lens, not separate curriculum/program/level. |
| `EvidenceFramework` / Dimension / Observation | Toppi | Toppi learning evidence truth. |
| `ProgressionDecision` | Toppi | Evidence-based Toppi level progression decision. |
| Toppi Season / specialty/intensive window | Toppi | Toppi-native experience structure. |
| TOS today's list | Projection | A composed operational read model, not canonical participant state. |
| BO dashboard/customer view | Projection | Composed monitoring read model, not canonical write authority. |
| Pinoria TV presence view | Projection | Read-only presentation-safe projection. |
| Toppi website trial form state | Surface/BFF until cutover | Web form transport/tracking is not long-term canonical business authority. |

## 4. Identity agreement

There is no umbrella `Student` entity.

Target identity relationship:

```text
Person
├── Household relationship(s)
├── PinoriaSelf
├── current StudentProfile / future explicit PinoLearner link
├── ToppiLearner
├── Staff relationship
└── authenticated principal/account link(s)
```

Rules:

1. The same Person may be a parent, Staff member, adult learner, PINO House learner, and/or Toppi learner.
2. A learner profile is a domain relationship/profile, not universal human identity.
3. The current production `StudentProfile` is preserved as PINO House state and later linked additively to `Person`.
4. A Toppi learner must not require a fake PINO House `StudentProfile` merely to obtain identity, presence, or a Pinoria character.
5. Identity resolution must preserve provenance and must not silently merge people only because a shared phone number or display name matches.

## 5. Pinoria agreement

Pinoria represents belonging across the PINO umbrella.

```text
Person
  ↓
PinoriaSelf
  ├── Character
  ├── Cosmetic / inventory state
  ├── presentation-safe profile
  └── future umbrella achievements that are genuinely shared
```

Domain-specific achievements/progression remain in their source domain. Pinoria may project or visually represent them without becoming their authority.

There is one continuous Pinoria self per Person. Do not create separate Toppi, Piano, Art, or Staff avatars.

The `vmtct/pinoria` repository is reserved for client/rendering/product concerns unless a later ADR changes that decision. Canonical Pinoria business state remains in Core.

## 6. Presence agreement

Physical presence and learning attendance are separate facts.

```text
Expected participation (domain/Staff truth)
              ↓
     ExpectedPresence projection
              ↓
             TOS
              ↓
           Check-in
              ↓
            Visit
         ┌────┼────┐
         ↓    ↓    ↓
        TOS   BO   Pinoria TV
              │
       domain Attendance
       remains separate
```

### ExpectedPresence producer agreement

PINO House producer derives expected participation from PINO House authority, including current Enrollment, Booking, Renewal Grace, and Registration rules.

Toppi producer derives expected participation from Toppi authority, including Toppi Enrollment, Toppi Open Studio, and Toppi Registration/trial rules.

Workforce may produce Staff expected presence from Shift authority where needed.

All producers normalize into one shared projection contract. The consumer must not need to understand the source domain's internal schema.

### Minimum normalized fields

The initial business contract requires:

- Person identity/reference;
- Venue identity;
- expected start/end window;
- source domain;
- source type;
- source reference;
- minimal operational context required by TOS;
- presentation context only where explicitly safe.

The projection must retain source provenance so an operator can reach the owning domain when a participation issue requires correction.

## 7. Surface agreement

### TOS

TOS owns daily operational UX, not business authority.

TOS reads expected/current presence and performs authorized commands through Core. For domain-specific work, it calls the owning domain contract rather than mutating a generic participant record.

TOS should eventually see one merged expected-today list across PINO House, Toppi, and Staff where applicable.

### BO

BO owns Founder/back-office monitoring and intervention UX.

BO may aggregate Person, Household, presence, PINO House, Toppi, Workforce, and growth projections. BO commands route to the canonical owner. BO does not write directly to Core tables.

### Toppi web/BFF

Toppi web owns public UX, locale, tracking/UTM intake, redirects, and web composition.

Once Toppi canonical capabilities are implemented in Core, web writes must be forwarded to Core contracts. Existing web-local trial lead persistence is transitional and requires an explicit backfill/cutover plan before authority moves.

### Pinoria TV

Pinoria TV is read-only. It consumes presentation-safe active presence + Pinoria state using snapshot/event projection contracts. It does not infer learning Attendance, enrollment, or commercial state.

## 8. Lead, Registration, Enrollment, Attendance, Visit

These concepts must remain distinct:

```text
Lead
= commercial/acquisition intent

Registration
= intent/reservation to participate in one domain experience

Enrollment
= durable domain participation relationship where that domain defines one

Attendance
= actual participation in a domain Session

Visit
= actual physical presence at a Venue
```

One business journey may legitimately create several of these records, linked by Person/Household and provenance.

Example:

```text
Toppi web trial submission
        ↓
shared Lead
        +
Toppi Trial Registration
        ↓
ExpectedPresence
        ↓
Visit / Pinoria arrival
        ↓
Toppi Attendance
        ↓
optional Toppi Enrollment
```

No object in that flow substitutes for another.

## 9. Toppi progression agreement

Toppi has one shared 10-Level Journey.

```text
Levels 1-5  → ProgressionBand: foundation
Levels 6-10 → ProgressionBand: development
```

`Tự tin giao tiếp` / `Confident communication` and `Vững nền ngôn ngữ` / `Strong language foundation` are `ObservationFocus` values.

They do not create separate curricula, programs, journeys, or level systems.

Evidence is multi-dimensional and progression is evidence-based. Toppi may model dimensions and observations explicitly; it must not collapse progression into one generic cross-domain score.

Internal teaching orchestration such as A/B/C blocks is not a learner/enrollment canonical and must not leak into shared identity/presence contracts.

## 10. Anti-genericization rules

Do not introduce umbrella abstractions merely because two domains use similar nouns.

The following are prohibited without a new accepted ADR proving identical invariants:

- generic cross-domain `Student`;
- generic `Level`;
- generic learning `Progress`;
- generic education `Enrollment`;
- generic cross-domain `Class`/`Session` authority;
- generic Open Studio entitlement/settlement model;
- a universal score/rubric spanning PINO House and Toppi.

Share identity, physical presence, Pinoria belonging, venue, growth relationship, and platform infrastructure. Keep pedagogy, commercial learning semantics, and participation authority domain-native.

## 11. Compatibility with current Core

This agreement does not invalidate current production PINO House state.

Current implementation may continue to use:

- `student_profiles`;
- StudentProfile-keyed `student_visits`;
- StudentProfile-keyed Pinoria characters/events;
- PINO House `ExpectedRosterService` / Arrival Desk behavior;
- current PINO House Subscription/Enrollment/Open Studio semantics.

These are compatibility/runtime facts, not permission to make new Toppi or Staff concepts depend on StudentProfile.

Future evolution must be additive first:

```text
current StudentProfile
        ↓ compatibility link
      Person
        ↓
   PinoriaSelf / Visit / shared projections
```

No destructive rename or production data rewrite is authorized by this document.

## 12. Implementation gates after acceptance

This agreement must be accepted before canonical Toppi runtime work starts.

After acceptance, the recommended non-destructive sequence is:

1. shared Person/Household/PinoriaSelf/Presence contract specification;
2. compatibility mapping from current StudentProfile to shared Person;
3. Toppi learner/program/enrollment/progression/evidence canonical specification;
4. shared ExpectedPresence projection specification and PINO House adapter;
5. Toppi expected-participation producer specification;
6. Toppi web-to-Core acquisition/trial cutover specification;
7. TOS/BO/Pinoria contract updates;
8. only then runtime code, migrations, staging, and production rollout under separately approved change slices.

No implementation step is authorized merely by merging this agreement.
