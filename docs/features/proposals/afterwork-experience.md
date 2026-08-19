---
title: PINO Afterwork Experience
document_type: FEATURE_SPEC
feature_id: afterwork-experience
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Founder product proposal; prototype and review only, not runtime implementation authority
surfaces: pino-core, pino-team-os, pino-afterwork
related_adrs:
code_modules:
---

# PINO Afterwork Experience

## Intent

PINO Afterwork is a weekend creative-leisure product for adults. It is not positioned as an adult art school or an adult piano course. The shared promise is a low-pressure, restorative creative pause that still produces a meaningful real-world outcome.

The product has two branches:

1. **Acrylic Afternoon** — weekend afternoon, guided acrylic painting from a curated sample/theme. One session should normally end with one finished canvas that the participant takes home.
2. **Piano Spa** — weekend evening, adult-first piano experience organized around songs the participant already loves. The learning design is reverse-engineered from the selected song so a beginner can create a recognizable musical outcome in the first session. A full song journey can progress toward a recorded performance and collectible vinyl/NFC artifact.

The primary UX and commercial audience is adults/parents. Family participation may be supported by selected sessions, but the adult remains a participant rather than merely the accompanying parent.

## Founder-approved public surface decision

The production public experience is a dedicated application surface:

- application/repository: **`pino-afterwork`**;
- production hostname: **`afterwork.pinohouse.art`**;
- root experience is served at `/` on that hostname, not as `pinohouse.art/afterwork`;
- `pino-web/app/afterwork-prototype` is temporary prototype evidence only and is not the production delivery architecture;
- `pino-team-os` remains the internal operational surface for staff;
- both public and internal surfaces eventually consume canonical Afterwork contracts from `pino-core`.

This decision is approved at product/architecture level but does not authorize deployment, DNS changes, runtime API integration, or canonical persistence while readiness remains `PROPOSAL_ONLY`.

## Behavior

### Public discovery

- The public Afterwork surface highlights sessions available for the coming weekend near the top of the experience.
- Visitors can browse by experience branch and themed collection.
- A collection is a discovery/curation layer, not a curriculum level.
- Acrylic offerings are individual paintings/themes.
- Piano offerings are individual songs.
- Public session cards communicate at minimum: offering, date/time, experience branch, duration, current availability state, and price presentation when applicable.

### Public booking

- A visitor can select a published Afterwork session and make a booking without creating a PINO child/student account.
- Initial party modes include one adult, multiple adults, and family where the session is family-friendly.
- A family booking remains adult-centric. Children in the party are participants/guests for this experience and are not automatically promoted into canonical PINO Student identity.
- The public flow collects only the contact and party information intentionally required to operate the booking.
- Booking does not require membership or an educational enrollment.

### Acrylic experience

- Acrylic is an immediate-completion experience: `pick -> paint -> finish -> take home`.
- It does not require a level/progression model for normal participation.
- Retention may come from returning to other paintings or collections; collection completion gamification is not part of v1.
- Launch catalog prototype contains four discovery collections with four paintings each: **Slow Living**, **Botanical Escape**, **Postcards**, and **After Rain**.
- Catalog membership does not imply that every offering is scheduled every weekend. Staff curate a smaller dated session set from the catalog.

### Piano Spa experience

- A single Piano Spa session can be booked as an experience.
- A participant may start or continue a **Song Journey** for a selected song.
- Canonical journey progress is semantic rather than merely `session N of M`. Proposed milestone vocabulary for product review: `melody -> two_hands -> dynamics -> expression -> performance`.
- Estimated session count may be shown for reassurance but is not a universal fixed-length course.
- Completing the defined journey may trigger fulfillment of a physical/digital artifact flow such as sleeve, obi, vinyl, final performance recording, and NFC release. Exact reward lifecycle remains a separate readiness decision within this feature or a child feature.

### Staff operations

TOS should provide a lightweight Afterwork operational module rather than exposing raw database tables.

Proposed staff views:

- This Weekend — sessions, occupancy, and items needing attention.
- Sessions — create/edit/publish/cancel operational sessions from curated offerings.
- Bookings — view public and manual bookings in one operational list; create manual bookings for phone/Zalo/in-person leads.
- Check-in — fast mobile-first attendance/check-in by session.
- Piano Journeys — view and update participant journey stage and reward fulfillment state.
- Catalog — manage or review collections and offerings according to eventual permission/publish rules.

The public surface and TOS MUST consume the same canonical Afterwork state; neither application surface may maintain a competing booking/session truth.

## Domain Rules

1. PINO Core is the intended canonical owner for durable Afterwork operational state once the feature is approved and implemented. Prototype UI state is explicitly non-canonical.
2. A collection is curation/discovery metadata; it does not imply progression or access entitlement.
3. An Acrylic offering does not require a Journey merely because Piano does.
4. A Piano Song Journey is specific to a participant/customer context and a piano song offering.
5. A public Afterwork customer/participant MUST NOT be represented as a `Student` merely to reuse existing child/member booking tables.
6. Family participation MUST NOT implicitly create a PINO Parent/Student relationship. Deliberate identity linking may be added later through an explicit identity contract.
7. Session capacity must be enforced by canonical server-side state, not by client-visible counts.
8. Public and staff/manual bookings must converge on one canonical booking lifecycle.
9. Published sessions may be exposed publicly; draft/internal session fields remain non-public.
10. Public booking identifiers, phone numbers, slugs, URLs, and emails are not authorization or canonical identity credentials.
11. Afterwork is weekend-centric in product presentation, but the domain model must not hard-code Saturday/Sunday as an invariant unless Founder later chooses that policy.
12. `afterwork.pinohouse.art` is the production public host. A route under `pinohouse.art` is not the canonical production surface.

## UX Implications

### Public

- Adult editorial/tactile aesthetic; avoid child-centric PINO gamification language or visuals.
- Acrylic should visually feel daylight/warm/tactile; Piano Spa may feel dusk/night/cinematic while remaining one brand.
- Availability appears early; visitors should not read a long program explanation before seeing bookable sessions.
- Booking should feel like reserving an experience, not enrolling at an education center.
- Recommended initial booking interaction is a drawer/modal with short party + contact capture.
- Family-friendly is an attribute of selected sessions, not a separate family product branch.
- Acrylic discovery should expose curated collection worlds and individual offering detail; the dated weekend schedule is a smaller active subset of the catalog.

### TOS

- Operational clarity over dashboard density.
- Staff should understand what is running, occupancy, and required action within seconds.
- Check-in is mobile-first and one-tap where authorization permits.
- Catalog and Session are distinct concepts: Catalog answers what PINO can offer; Session answers what is actually running at a date/time.
- The app may hide or disable actions based on effective permission, but UI visibility is never the authorization boundary.

### Prototype evidence

Current mock prototypes intentionally use local arrays/client state only:

- temporary public prototype: `pino-web` branch `prototype/afterwork-v0` at `/afterwork-prototype`;
- staff prototype: `pino-team-os` branch `prototype/afterwork-ops-v0` at `/afterwork-prototype`.

The public prototype is to be migrated to `pino-afterwork` once the dedicated repository exists. These prototypes are product evidence only and MUST NOT be treated as canonical schemas, permission models, API contracts, or production implementations.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

- **Canonical owner/module:** proposed new `afterwork` module in `pino-core`.
- **Proposed canonical concepts:** Collection, Offering, Session, Booking, Customer/Participant context, optional Piano Song Journey, Journey Progress, Reward/Fulfillment state.
- **Canonical IDs:** opaque UUIDv7 if/when implemented in Core.
- **External/presentation identifiers:** slugs, phone, email, public booking reference, media URLs, social campaign parameters.
- **Cross-module dependencies:** Core Media for curated imagery is a candidate reuse; canonical User/Person/party identity needs technical review before deciding whether Afterwork owns a customer profile or references an existing person identity.
- **Explicit unresolved decision:** do not create a duplicate adult-person identity if Core already has or is about to have a suitable canonical Person concept. Equally, do not force Afterwork adults into Student/Parent entities.
- **Session reuse decision:** existing learning/Open Studio `sessions` semantics may not fit Afterwork. Technical readiness must decide whether to extend a generic scheduling/session kernel or keep an Afterwork-owned session entity behind a common application contract. Do not extend `delivery_kind` ad hoc from an app surface.
- **Surface ownership:** `pino-afterwork` owns public presentation/delivery only; it does not own durable Afterwork truth.

Status: **IN_PROGRESS**.

### F2. Access Control, Actor Context, and Trust Zone

#### Actors

- anonymous/public visitor: browse published sessions and submit a public booking request;
- Afterwork customer: represented by contact/booking context in v1; authenticated self-service is not required for MVP;
- authorized staff/operator: view operational sessions/bookings, create manual booking, check in attendees, update allowed journey progress;
- authorized manager/founder: create/publish/cancel sessions and manage catalog according to eventual permission design.

#### Trust Zone and Data Exposure

Public fields should be intentionally bounded to published collection/offering/session presentation, availability, and booking confirmation data. Staff-only fields may include participant contact details, internal notes, facilitator assignments, operational counts, and journey/reward state.

#### Permissions

Candidate permission concepts, to be reconciled into the canonical Access Control permission registry before runtime implementation:

- `afterwork.read`
- `afterwork.booking.operate`
- `afterwork.session.manage`
- `afterwork.catalog.manage`
- `afterwork.journey.operate`

These strings are proposal vocabulary only until registered by the approved Access Control contract.

#### Scope

Initial proposal: CENTER scope for ordinary operations, with Founder/global administration only where genuinely required. Technical review must confirm scope mapping and whether any action needs GLOBAL scope.

#### Context / Ownership Rules

- public booking mutation may target only a currently published/bookable session;
- staff mutation requires effective canonical authorization and target-center scope;
- direct server calls must not bypass publish state, lifecycle, capacity, or permission checks.

#### UI Visibility

TOS may hide/disable operations based on effective access. Public UX exposes only public actions.

#### Server Enforcement

All durable session/catalog/booking/journey mutations must enforce the canonical Core boundary. Client state must never be accepted as permission or capacity truth.

#### Explicit Deny Cases

- staff without explicit permission calls a protected mutation;
- public caller attempts draft-session read or staff-only field access;
- booking targets cancelled/closed/unpublished session;
- public caller supplies internal actor/relationship IDs as authority;
- direct API call attempts to exceed capacity.

Status: **IN_PROGRESS**, dependency on `tos-access-control` runtime integration.

### F3. Lifecycle and Time

Proposed lifecycle vocabulary for review:

- Collection/Offering: `draft | published | archived`.
- Session: `draft | published/open | closed | cancelled | completed`.
- Booking: `holding? | confirmed | cancelled | attended | no_show`; whether a temporary holding state is needed depends on payment/reservation design.
- Piano Journey: `active | paused | completed | cancelled`.
- Reward/Fulfillment: exact lifecycle TBD.

Transitions must be explicit. Historical bookings, attendance, completed journeys, and fulfillment records are not hard-deleted for UI convenience.

Business time is center-local (`Asia/Ho_Chi_Minh` for Cần Thơ under current center context) while canonical timestamps remain unambiguous. Center identity/local-time contract should be reused rather than hard-coding timezone in feature code.

Status: **IN_PROGRESS**. Holding/payment and reward lifecycle remain unresolved.

### F4. Mutation Safety, Idempotency, and Concurrency

- booking seat consumption must not exceed session capacity under concurrent public/manual requests;
- the same retried booking command must not create duplicate bookings/seat consumption;
- publish/cancel/check-in/journey mutations should use command/request IDs where retry can duplicate business effects;
- stale operational edits require version/conflict behavior rather than silent overwrite;
- booking state + capacity effect + material audit must commit within the protected transactional boundary where correctness requires atomicity;
- phone number deduplication is not sufficient as customer identity or booking idempotency.

Status: **IN_PROGRESS** pending canonical persistence model.

### F5. Audit and Change Provenance

Proposed auditable mutations:

- session publish/cancel/material capacity change;
- staff-created manual booking and staff cancellation;
- attendance/no-show correction;
- material Piano Journey stage correction after initial record;
- reward/vinyl/NFC fulfillment state changes;
- catalog publish/archive if catalog becomes Core-owned public content.

Candidate audit taxonomy remains to be finalized during technical readiness. State + required audit must be atomic where divergence would make operations unexplainable.

Public booking creation is domain history and may not require privileged audit beyond canonical booking provenance; do not duplicate every business row into the audit log without reason.

Status: **IN_PROGRESS**.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- public Afterwork adults are not coerced into Student identity;
- Acrylic does not require Journey progression;
- capacity is enforced canonically;
- public and manual bookings converge on one canonical lifecycle;
- protected TOS mutations require server-side authorization.

#### `POLICY`

Potential policy candidates are deliberately not finalized in this proposal. Examples that may become Founder policy only if historical/effective-date behavior is required: default cancellation window, default booking-open/close rules, or default family-age constraints. Do not place them in Policy Center until the product decision and history semantics are explicit.

#### `OPERATIONAL_DECISION`

- which offerings are active this weekend;
- specific session date/time/capacity/facilitator;
- session price/presentation for MVP unless later promoted to historical commercial policy;
- family-friendly flag per offering/session;
- session publish/cancel decision;
- manual booking and operational notes.

#### `DEPLOYMENT_CONFIG`

- public hostname **`afterwork.pinohouse.art`**;
- dedicated public application/repository **`pino-afterwork`**;
- Core service binding/base URL;
- environment names, D1 bindings, secrets, analytics keys.

Status: **IN_PROGRESS**. Public surface/hostname choice is Founder-approved; no new Policy Center payload is approved by this proposal.

### F7. Errors, Observability, and Operational Failure

Candidate stable public outcomes:

- session unavailable/closed;
- session full;
- invalid party/contact details;
- duplicate/replayed request handled idempotently;
- booking conflict/retry;
- service temporarily unavailable.

Public callers receive bounded errors without raw D1/vendor details or unnecessary participant/contact data. Private logs use request/correlation IDs and redact phone/email where full values are unnecessary. TOS should surface operational failures clearly without presenting a successful publish/check-in/booking when Core did not commit it.

Status: **IN_PROGRESS**.

## Acceptance Criteria

For Founder/product approval of the proposal:

- Public prototype clearly presents Afterwork as an adult-first restorative weekend product with Acrylic Afternoon and Piano Spa.
- Bookable weekend sessions appear near the top of the public experience.
- Acrylic supports one-session completion without a level/journey requirement.
- Acrylic prototype supports 4 collections × 4 paintings and distinguishes catalog offerings from active weekend sessions.
- Piano supports themed song discovery and an optional multi-session Song Journey.
- Family-friendly participation does not recenter the UX on children or auto-create Student identity.
- TOS prototype demonstrates This Weekend, Sessions, Bookings, Check-in, Piano Journeys, and Catalog as an operational module.
- Production public delivery architecture is `pino-afterwork` at `afterwork.pinohouse.art`, not a route under `pinohouse.art`.
- Public and internal designs assume one future canonical Core state rather than separate databases.
- Prototype code performs no canonical runtime writes while readiness remains `PROPOSAL_ONLY`.

Before runtime implementation approval:

- adult/customer identity reuse vs new canonical entity is resolved;
- Afterwork session ownership/reuse decision is resolved;
- booking lifecycle including any payment/hold semantics is resolved;
- canonical permissions/scopes are registered through Access Control;
- capacity/idempotency/concurrency invariants are specified and testable;
- audit event taxonomy is specified;
- public/private API field exposure is specified;
- Media contract for offering artwork/performance assets is confirmed;
- feature registry/index remain valid and a technical handoff exists before `READY_FOR_CODEX`.

## Non-goals

- Child membership, Open Studio passes, Premium subscription access, or trial entitlements.
- Turning family guests into PINO Students automatically.
- A generic event/workflow engine.
- A generic commerce/payment platform in v1.
- Full CRM/marketing automation.
- Forcing Acrylic into the Piano Journey/reward model.
- Production deployment from a prototype branch.
- Serving the production Afterwork experience under `pinohouse.art/afterwork`.

## Technical Readiness

Current state: **PROPOSAL_ONLY**.

Known blockers/prerequisites:

1. Resolve adult/person/customer canonical identity boundary.
2. Resolve whether Afterwork Session/Booking should reuse platform primitives, extend existing learning-delivery entities, or own a bounded model with shared infrastructure.
3. Complete Access Control permission/scope integration for protected TOS operations.
4. Decide whether v1 booking reserves without payment; payment/holding semantics must not be guessed by implementation.
5. Confirm Media reuse for collection/offering artwork and future performance/NFC assets.
6. Create/scaffold the approved `pino-afterwork` repository and migrate the public prototype there; repository creation is delivery setup, not a new product decision.
7. Produce runtime handoff only after Founder approval and F1–F7 completion.

## Related

- `docs/platform-foundations.md`
- `docs/feature-governance.md`
- `docs/founder-delivery-entry-contract.md`
- `docs/features/approved/tos-access-control.md`
- `docs/features/approved/center-identity.md`
- `docs/adr/0008-r2-media-foundation.md`

## Registry note

`feature_id: afterwork-experience` is registered as `PROPOSAL_ONLY`. Prototype branches remain evidence only until the feature reaches Founder approval, completed technical readiness, and a registered implementation handoff.
