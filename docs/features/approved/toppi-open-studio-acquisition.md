---
title: Toppi Open Studio Acquisition Integration
feature_id: toppi-open-studio-acquisition
feature_kind: INTEGRATION_SLICE
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved integration from child-learner Open Studio discovery into canonical Toppi enrollment
surfaces: pino-core, pino-web, pino-team-os
related_adrs: docs/adr/0037-pino-umbrella-canonical-ownership-and-toppi-boundary.md, docs/adr/0038-shared-child-learner-and-toppi-enrollment-v1.md, docs/adr/0039-child-open-studio-and-toppi-acquisition-boundary.md
code_modules:
---

# Toppi Open Studio Acquisition Integration

## Intent

Connect Toppi discovery to the existing Open Studio child-learner PLG without creating a second lead, trial, learner, booking, or enrollment authority.

Doctrine:

> Open Studio owns discovery and pre-enrollment participation; Toppi Enrollment owns paid Toppi learning. This slice only governs the handoff between them.

This is a bounded integration slice and should retire after the cutover is proven.
## Boundary

This slice composes `PLT-OPEN-STUDIO`, `PLT-SYLLABUS`, `PLT-DELIVERY`, `PLT-PARTICIPATION`, and `TPP-ENR` through their owner contracts.

`PLT-OPEN-STUDIO` remains canonical for Open Studio child-discovery classification, eligibility/exposure, Pass semantics where applicable, guest/sibling discovery rules, and Open Studio-specific provenance. It composes `PLT-PARTICIPATION` Registration/Booking/Attendance and `PLT-DELIVERY` hard-capacity contracts; it does not take ownership of those underlying facts.

For TPP-OS discovery occurrence identity, `PLT-DELIVERY` owns the bounded `OPEN_STUDIO_DISCOVERY` Session compatibility mode from ADR 0039. That Session has no House Path/Running Class and binds one exact published shared Syllabus version; it is a discovery/physical-capacity occurrence only and is never a TPP-ENR paid-learning `ToppiSession`. Open Studio Listing and Participation continue to reference its ordinary canonical `session_id`.

`PLT-PARTICIPATION` owns the matching day-of discovery branch. A pre-canonical confirmed Registration first `PRESENT` may atomically resolve/create shared StudentProfile + active GuardianRelationship, link the Registration, open/reuse the Center StudentVisit, and create `EXPLORE` SessionParticipation + canonical Attendance. Unlike `HOUSE_PATH`, discovery creates no House Membership, Classroom Diary, Session Learning Owner, Subscription/Enrollment, Service Unit, Toppi Enrollment/LevelPackage, or Toppi-native Attendance. For an already-canonical Student, a confirmed `EXPLORE` Booking may settle discovery `PRESENT` through the same Participation authority without a Pass/Membership/Diary. The branch is selected from persisted Session context, never client input.

`TPP-ENR` remains canonical for Toppi Enrollment, Program/Level placement, LevelPackage, Service Units, DeliverySlot placement, progression, completion, and renewal.

This slice owns only:

- marking a published Open Studio Listing as Toppi-discovery-capable through canonical Syllabus/owner resolution;
- projecting Toppi discovery opportunities to the public child-learner acquisition surface;
- defining the bounded discovery-to-conversion provenance semantics while owner-controlled Registration/Booking/Attendance remain source truth; the durable successful source-to-Enrollment link is persisted atomically by TPP-ENR, not owned by TPP-OS;
- deciding whether an attended discovery record is eligible to be offered for Toppi conversion;
- executing an explicit, idempotent handoff command that asks `TPP-ENR` to create the canonical DRAFT enrollment/package flow.

It does not own general CRM Lead state, payment, adult acquisition, Afterwork, Parent identity, Student identity, Attendance, capacity, or Toppi enrollment semantics.

## Audience invariant

Open Studio under this integration serves a child learner with Guardian context or a bounded pre-canonical child guest/sibling Registration that may later establish canonical Guardian/Student relationships.

Adult participants and Afterwork are outside this feature and outside `PLT-OPEN-STUDIO`.
## Canonical flow

```text
Public Toppi discovery listing
  -> Open Studio Registration or authorized Student Booking
  -> hard-capacity admission
  -> EXPLORE participation
  -> qualifying Attendance
  -> canonical Student + active GuardianRelationship required
  -> explicit "Convert to Toppi" decision
  -> TPP-ENR create DRAFT Enrollment + 12-unit LevelPackage
  -> ordinary Toppi placement/activation rules
```

Registration, Attendance, or presence at a Toppi discovery experience never creates a Toppi Enrollment automatically.

A public phone/name submission never establishes identity, guardianship, enrollment authority, or Toppi placement.

## Discovery semantics

Toppi discovery uses Open Studio `KHAM_PHA` unless a later approved product decision explicitly maps another Open Studio experience type. A Listing must resolve a published shared Syllabus whose `TOPPI_PROGRAM` ownerId is one canonical TPP-ENR `ToppiProgramCode`. Both v1 Program codes are active; no separate Program UUID/lifecycle is inferred. Client-supplied Program, Level, or Enrollment IDs are not authority.

The discovery record may retain campaign/source attribution, public landing variant, Listing, Session, Syllabus version, intended Program, Registration/Student participant, Attendance outcome, and correlation ID.

Initial Toppi Level remains an explicit `TPP-ENR` operational placement decision; discovery participation must not infer or mutate Level progression.
## Conversion contract

Conversion is an authenticated staff/BO operational decision after qualifying participation. The command must:

- resolve the source Open Studio participation canonically;
- require PRESENT qualifying Attendance or a later approved equivalent;
- require an ACTIVE canonical StudentProfile and ACTIVE GuardianRelationship before enrollment creation;
- resolve exactly one Toppi Program from canonical Syllabus/Listing provenance;
- reject already-converted source participation;
- call the existing `TPP-ENR` create-DRAFT contract rather than writing Toppi tables directly;
- pass opaque source participation provenance into the TPP-ENR create contract so source lineage, Enrollment/Package/+12, command receipt, and required audit commit atomically under the Toppi owner boundary;
- preserve command idempotency so interrupted responses replay the canonical prior result rather than creating a second Enrollment.

The conversion may prefill Program and source context, but Program/Level/DeliverySlot review remains explicit where `TPP-ENR` requires it.

## Lead and CRM projection

No new `Lead` aggregate is introduced. A CRM or analytics system may receive an outbound projection derived from Registration and discovery provenance. That projection is non-authoritative and cannot be used to authorize participation, resolve child identity, or create Enrollment.

## Public and staff UX implications

Public Web may present Toppi alongside other child Open Studio discovery opportunities in one acquisition shell. Toppi presentation can have distinct copy/art while using the same Registration and capacity contracts.

BO may show a post-attendance conversion candidate with an explicit `Convert to Toppi` action inside the existing Toppi workspace. F0 authorizes no TOS conversion action. There is no automatic conversion on check-in, Attendance settlement, or public form submission.
## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. No duplicate Toppi learner identity. Open Studio Registration remains pre-canonical; Toppi conversion requires canonical Student/Guardian truth.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. Public acquisition is bounded and rate/abuse protected. F0 conversion-candidate reads are BO-only and require `team.bo.access`, `toppi.enrollment.view`, and bounded `student.profile.view`; conversion mutation is BO-only and requires `team.bo.access` plus `toppi.enrollment.manage` with canonical Center/scope/context. Visible UI state and possession of IDs never authorize conversion.

### F3. Lifecycle and Time

COMPLETE. Discovery Registration/Booking/Attendance keep their existing lifecycles. Conversion records source participation and conversion instant; later Enrollment changes never rewrite discovery history.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE. Discovery first-PRESENT settlement is itself mode-safe and atomic under PLT-PARTICIPATION: shared Student/Guardian/Visit/EXPLORE Participation/Attendance commit together without House Membership/Diary. One qualifying source participation may then create at most one canonical Toppi enrollment cycle through this integration. TPP-ENR atomically owns the unique opaque creation-source link together with Enrollment/Package/+12/receipt/audit; TPP-OS performs no correctness-critical post-commit write. Retries return the prior canonical result at each owner boundary; changed-payload or reused-source conflicts fail closed.

### F5. Audit and Change Provenance

COMPLETE. Successful conversion provenance records source Listing/Session/Syllabus, participant, Program, actor, source Attendance reference, resulting Enrollment/Package IDs, effective/record time, and correlation inside the atomic TPP-ENR creation transaction without unnecessary child PII. TPP-OS may audit material denied conversion attempts, but no separate post-success audit write is required for correctness.

### F6. Policy, Configuration, and Decision Ownership

COMPLETE. Child-only Open Studio audience and explicit staff conversion are invariants. Toppi Program/Level/DeliverySlot review stays a TPP-ENR operational decision. No new Policy Center stream is introduced; campaign/copy are content inputs and rate-limit/host/binding values are deployment config.

### F7. Errors, Observability, and Operational Failure

COMPLETE. Stable failures distinguish missing/nonqualifying discovery, invalid Program provenance, missing Guardian relationship, duplicate conversion, authorization denial, Toppi enrollment conflict, and dependency failure. Public diagnostics remain PII-bounded and private logs retain correlation IDs.

## Acceptance criteria

- Toppi can appear as a child-learner Open Studio discovery opportunity without a separate trial/lead authority.
- Public registration does not create Toppi Enrollment.
- Qualifying discovery Attendance can establish/reuse canonical Student + active GuardianRelationship through the PLT-PARTICIPATION discovery branch without creating House Membership/Diary and can then surface an explicit conversion candidate.
- Conversion requires canonical Student + active GuardianRelationship and server-resolved Toppi Program provenance.
- Conversion delegates enrollment creation to `TPP-ENR` and is idempotent.
- F0 conversion candidate/read and mutation are BO-only under existing Toppi permission surface applicability; no TOS conversion is authorized.
- PINO House Open Studio behavior remains unchanged.
- Afterwork/adult flows remain completely outside Open Studio and this integration.
- No duplicate Student, Guardian, Attendance, capacity, Registration, or Enrollment authority is introduced.
## Non-goals

- adult/Afterwork acquisition;
- generic CRM lead management;
- payment, invoicing, deposit, or checkout;
- automatic Enrollment creation from Registration or Attendance;
- Toppi Level assessment or placement automation;
- Toppi classroom execution/progression;
- redesign of Open Studio Pass economics;
- redesign of public Web visual language beyond the bounded Toppi discovery surface;
- TOS conversion action or widening BO-only Toppi enrollment permissions to TOS;
- production deploy or data mutation as part of this governance slice.

## Technical readiness

`READY_FOR_IMPLEMENTATION` for a bounded F0 integration. Existing `PLT-OPEN-STUDIO`, shared Syllabus, Participation/Attendance, Member Authentication, Delivery capacity, and `TPP-ENR` contracts are prerequisites. This approval includes only the owner-owned bounded extensions documented by the F0 handoff: Delivery discovery Session mode, Open Studio discovery Listing mode, Participation discovery first-PRESENT/direct-Booking/day-of/correction branch, and TPP-ENR creationSource provenance. Implementation must compose those contracts and must stop rather than add direct cross-domain table writes or fabricate House learning state.

## Retirement condition

After public Toppi discovery, qualifying participation, explicit conversion, and `TPP-ENR` handoff are proven end-to-end and the durable owner contracts contain all required seams, this integration slice should be retired. Durable product authority remains with `PLT-DELIVERY`, `PLT-SYLLABUS`, `PLT-OPEN-STUDIO`/`PLT-PARTICIPATION`, and `TPP-ENR`; TPP-OS retains none after retirement.