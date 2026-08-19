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

PINO Afterwork is a weekend creative-leisure product for adults. It is not positioned as an adult art school or adult piano course. The shared promise is a low-pressure restorative creative pause that still produces a meaningful real-world outcome.

The product has two branches:

1. **Acrylic Afternoon** — guided acrylic painting from a curated sample/theme. One session normally ends with one finished canvas taken home.
2. **Piano Spa** — song-first restorative piano for adults. A participant can book a single experience or continue a Song Journey toward a recorded performance and collectible vinyl/NFC artifact.

Adults/parents are the primary UX and commercial audience. Selected sessions may support family participation without recentering the experience on children.

## Founder-approved decisions

### Public surface

- dedicated application/repository: **`pino-afterwork`**;
- production hostname: **`afterwork.pinohouse.art`**;
- root experience is served at `/` on that hostname, not at `pinohouse.art/afterwork`;
- `pino-web/app/afterwork-prototype` is temporary product evidence only;
- `pino-team-os` is the internal operational surface;
- both surfaces eventually consume canonical Afterwork contracts from `pino-core`.

### Booking commercial model

Afterwork v1 uses a **light-deposit reservation model** rather than immediate confirmed booking with payment at PINO.

Canonical product lifecycle intent:

```text
select published session
        ↓
create temporary seat hold
        ↓
HOLDING
        ↓ deposit confirmed
CONFIRMED
   ├──→ CANCELLED
   ├──→ ATTENDED
   └──→ NO_SHOW

HOLDING ── hold expires / payment not completed ──→ EXPIRED
```

Rules approved at product level:

- a seat is only fully confirmed after the required deposit is confirmed;
- a temporary `HOLDING` booking consumes/reserves capacity for a bounded hold window so another concurrent booking cannot take the same seat;
- an unpaid hold automatically becomes `EXPIRED` when its hold window ends and its reserved capacity is released;
- deposit amount is not a global Afterwork constant. It is resolved from the commercial configuration of the specific session/offering at booking time and snapshotted onto the booking/payment obligation;
- the remaining balance, if any, may be collected later according to session commercial terms;
- exact hold duration, deposit calculation defaults, refund/cancellation policy, and payment provider are not yet approved and MUST NOT be invented by implementation;
- this approval defines domain lifecycle semantics only. It does not authorize payment-provider integration while readiness is `PROPOSAL_ONLY`.

## Behavior

### Public discovery

- Surface sessions available for the coming weekend near the top of the page.
- Visitors browse by experience branch, collection, and offering.
- Collection is curation/discovery, never a curriculum level.
- Acrylic offerings are paintings/themes; Piano offerings are songs.
- A session is a dated operational instance of an offering.

### Public booking

- A visitor can book without creating a child/student account or membership.
- Initial party modes: one adult, multiple adults, and family when the session is family-friendly.
- Contact + party details are collected before creating a hold.
- The booking UX communicates clearly that the seat is **held, not confirmed**, until deposit completion.
- Successful deposit confirmation changes the booking to `CONFIRMED` and shows a durable booking reference.
- Failed/abandoned payment must never be presented as confirmed.
- Expired holds must not remain counted in available-capacity projections.

### Acrylic experience

- Acrylic is `pick -> paint -> finish -> take home`.
- No level/journey is required.
- Launch catalog prototype: four collections × four paintings: **Slow Living**, **Botanical Escape**, **Postcards**, **After Rain**.
- Catalog membership does not mean an offering is scheduled every weekend; staff curate a smaller active session set.

### Piano Spa experience

- A single Piano Spa session is bookable as an experience.
- A participant may start/continue a **Song Journey**.
- Journey progress is semantic, proposed vocabulary: `melody -> two_hands -> dynamics -> expression -> performance`.
- Estimated session count may be shown but is not a universal fixed-length course.
- Completion may trigger sleeve, obi, vinyl, recording, and NFC fulfillment; exact reward lifecycle remains unresolved.

### Staff operations

TOS should expose an operational module rather than raw tables:

- **This Weekend** — sessions, live capacity, holds/confirmed bookings, attention items.
- **Sessions** — create/edit/publish/cancel sessions from curated offerings.
- **Bookings** — public + manual bookings in one lifecycle view, including `HOLDING`, `CONFIRMED`, `EXPIRED`, `CANCELLED`, `ATTENDED`, `NO_SHOW`.
- **Check-in** — fast mobile-first attendance for confirmed participants.
- **Piano Journeys** — journey progress and fulfillment state.
- **Catalog** — collections/offerings according to eventual permissions.

A manual staff booking that requires deposit follows the same canonical lifecycle as a public booking unless an explicitly authorized staff override is designed later. Public and staff surfaces MUST share one canonical state.

## Domain Rules

1. Core is the intended canonical owner for durable Afterwork operational state once approved and implemented.
2. Collection is curation metadata, not progression or entitlement.
3. Acrylic does not require Journey progression.
4. A Piano Song Journey belongs to a participant/customer context + song offering.
5. An Afterwork adult MUST NOT be represented as a `Student` merely to reuse child/member booking tables.
6. Family participation MUST NOT implicitly create Parent/Student identity.
7. Capacity is canonical server-side state.
8. Public and staff/manual bookings converge on one lifecycle.
9. `HOLDING` consumes capacity only until its canonical expiry instant; `EXPIRED` releases it.
10. `CONFIRMED` requires successful satisfaction of the required deposit obligation unless a future authorized override contract explicitly says otherwise.
11. Deposit amount and applicable commercial terms are snapshotted for the booking; later pricing changes do not rewrite historical booking obligations.
12. Published sessions may be public; draft/internal fields remain private.
13. Phone, email, slugs, URLs, and booking references are not authorization credentials or canonical identity.
14. Weekend-centric presentation is not a hard-coded Saturday/Sunday domain invariant.
15. Production public host is `afterwork.pinohouse.art`.

## UX Implications

### Public

- Adult editorial/tactile visual language; no child-centric gamification.
- Acrylic = daylight/warm/tactile; Piano Spa = dusk/night/cinematic within one brand.
- Availability appears early.
- Booking feels like reserving an experience, not educational enrollment.
- Recommended flow: session -> party/contact -> temporary hold -> deposit -> confirmation.
- The UI must visibly distinguish **Seat held** from **Booking confirmed**.
- Family-friendly is an attribute, not a family product branch.

### TOS

- Staff should understand what runs, occupancy, active holds, confirmed seats, and needed actions within seconds.
- Catalog and Session are distinct concepts.
- Check-in only operates on eligible booking states.
- UI visibility is never the authorization boundary.

### Prototype evidence

Current mock evidence:

- temporary public prototype: `pino-web` branch `prototype/afterwork-v0` at `/afterwork-prototype`;
- staff prototype: `pino-team-os` branch `prototype/afterwork-ops-v0` at `/afterwork-prototype`.

The public prototype is being migrated to the dedicated `pino-afterwork` repository. Prototype state is non-canonical and introduces no runtime payment behavior.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

- proposed Core module: `afterwork`;
- proposed concepts: Collection, Offering, Session, Booking, Participant/Customer context, Deposit Obligation/Payment Reference, optional Piano Journey, Journey Progress, Reward/Fulfillment;
- IDs: opaque UUIDv7 when implemented;
- slugs, phone, email, payment-provider IDs, public booking refs and media URLs are external/presentation identifiers;
- adult Person/Customer identity reuse vs bounded Afterwork participant profile remains unresolved;
- existing learning/Open Studio Session/Booking semantics must not be extended ad hoc; reuse vs bounded model is a technical-readiness decision;
- `pino-afterwork` owns presentation only, not durable truth.

Status: **IN_PROGRESS**.

### F2. Access Control, Actor Context, and Trust Zone

Actors:

- anonymous visitor: browse published content and initiate booking/hold;
- Afterwork customer: contact/booking context in v1; authenticated self-service is not required;
- authorized operator: operational reads, manual bookings, check-in, allowed journey updates;
- manager/founder: session/catalog management according to future permission registration;
- payment callback/system actor: may confirm deposit only through a validated trusted integration contract.

Candidate permission vocabulary remains proposal-only:

- `afterwork.read`
- `afterwork.booking.operate`
- `afterwork.session.manage`
- `afterwork.catalog.manage`
- `afterwork.journey.operate`

Protected TOS mutations require canonical server authorization. Payment confirmation MUST NOT trust client-declared success.

Status: **IN_PROGRESS**, dependent on TOS Access Control runtime integration.

### F3. Lifecycle and Time

- Collection/Offering: `draft | published | archived`.
- Session: `draft | published/open | closed | cancelled | completed`.
- Booking: `holding | confirmed | expired | cancelled | attended | no_show`.
- Piano Journey: `active | paused | completed | cancelled`.
- Reward/Fulfillment: TBD.

Approved booking transitions:

- create hold -> `holding`;
- valid deposit confirmation while hold is eligible -> `confirmed`;
- hold timeout -> `expired`;
- confirmed cancellation -> `cancelled`;
- confirmed attendance -> `attended`;
- eligible completed-session absence -> `no_show`.

`holding_expires_at` must be explicit canonical time, not inferred from UI timers. Historical bookings are not hard-deleted. Center-local display time uses the canonical center time contract; timestamps remain unambiguous.

Status: **IN_PROGRESS**. Exact hold-duration/refund policies remain unresolved, but the booking-state model is Founder-approved.

### F4. Mutation Safety, Idempotency, and Concurrency

- creating a hold and reserving seats must be atomic with capacity validation;
- total live seat consumption from eligible `holding` + `confirmed` states must never exceed session capacity;
- expiry releases capacity deterministically and safely under concurrent booking attempts;
- retried hold/payment-confirmation commands must be idempotent;
- a payment confirmation after an invalid/expired hold requires explicit conflict/reconciliation behavior and must not silently overbook;
- provider callbacks must be deduplicated by stable provider event/payment identity;
- pricing/deposit obligation must be snapshotted before external payment begins;
- state + materially required audit must share a protected transaction boundary where divergence would make the operation unexplainable.

Status: **IN_PROGRESS** pending persistence/payment adapter design.

### F5. Audit and Change Provenance

Material audit candidates:

- session publish/cancel/capacity changes;
- staff manual booking/cancellation/authorized override if one is later approved;
- deposit confirmation/reconciliation initiated by trusted system or staff correction;
- attendance/no-show correction;
- material Piano Journey correction;
- reward/vinyl/NFC fulfillment changes;
- catalog publish/archive if Core-owned.

Normal public hold creation/expiry is canonical domain history and does not need duplicated privileged audit merely for volume. Payment-provider event provenance must remain traceable without leaking secrets.

Status: **IN_PROGRESS**.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- adults are not coerced into Student identity;
- Acrylic has no required Journey;
- capacity is canonical;
- public/manual bookings share lifecycle;
- `HOLDING` is not `CONFIRMED`;
- deposit success is required for normal confirmation;
- historical commercial obligation is snapshotted;
- protected TOS actions require server authorization.

#### `POLICY` candidates not yet approved

- default hold duration;
- cancellation/refund window;
- default deposit rule by product/collection.

These become Policy Center concerns only if historical/effective-dated governance is needed.

#### `OPERATIONAL_DECISION`

- active weekend offerings;
- session date/time/capacity/facilitator;
- specific price/deposit terms within allowed policy;
- family-friendly flag;
- publish/cancel;
- manual booking and notes.

#### `DEPLOYMENT_CONFIG`

- `afterwork.pinohouse.art`;
- `pino-afterwork` deployment;
- Core binding/base URL;
- payment provider endpoint/secrets;
- environment/D1/analytics configuration.

Status: **IN_PROGRESS**.

### F7. Errors, Observability, and Operational Failure

Stable public outcomes should include:

- session unavailable/closed;
- session full;
- hold created;
- hold expired;
- invalid party/contact;
- payment pending/failed/not verified;
- booking conflict/retry;
- duplicate/replayed request handled idempotently;
- service/payment dependency unavailable.

Public responses expose bounded information only. TOS must never show confirmed success when Core/payment verification did not commit it. Logs redact unnecessary contact/payment data and use correlation IDs for booking/payment investigation.

Status: **IN_PROGRESS**.

## Acceptance Criteria

For Founder/product approval:

- adult-first Acrylic Afternoon + Piano Spa positioning is clear;
- weekend availability appears near the top;
- Acrylic has four collections × four paintings and no required progression;
- Piano supports song discovery + optional Journey;
- family-friendly behavior stays adult-centric;
- TOS prototype covers This Weekend, Sessions, Bookings, Check-in, Piano Journeys, Catalog;
- production surface is `pino-afterwork` at `afterwork.pinohouse.art`;
- prototype booking visibly demonstrates `HOLDING -> deposit -> CONFIRMED` rather than instant confirmation;
- public/TOS prototypes assume one future Core state.

Before runtime implementation approval:

- adult/customer identity boundary is resolved;
- Afterwork Session/Booking reuse vs bounded ownership is resolved;
- hold-duration semantics and late-payment conflict behavior are specified;
- deposit commercial configuration ownership is specified;
- payment provider/adapter contract is specified or explicitly deferred behind a provider-neutral interface;
- canonical permissions/scopes are registered;
- concurrency/idempotency invariants are testable;
- audit taxonomy is finalized;
- public/private API exposure is specified;
- Media contract is confirmed;
- technical handoff exists before `READY_FOR_CODEX`.

## Non-goals

- Child membership/Open Studio/Premium/trial entitlements.
- Automatically turning family guests into Students.
- Generic workflow/commerce/payment platform.
- Full CRM/marketing automation.
- Forcing Acrylic into Piano progression.
- Production deployment from prototype work.
- Serving production Afterwork under `pinohouse.art/afterwork`.

## Technical Readiness

Current state: **PROPOSAL_ONLY**.

Known blockers/prerequisites:

1. Resolve adult/person/customer canonical identity boundary.
2. Resolve bounded vs shared Session/Booking ownership.
3. Complete Access Control permission/scope integration.
4. Resolve exact hold-duration, cancellation/refund, and late-payment semantics; the light-deposit lifecycle itself is already Founder-approved.
5. Choose or abstract the payment-provider integration without allowing client-declared payment success.
6. Confirm Media reuse for offering artwork and performance/NFC assets.
7. Scaffold `pino-afterwork` and migrate the public prototype there.
8. Produce runtime handoff only after Founder approval and completed F1-F7 review.

## Related

- `docs/platform-foundations.md`
- `docs/feature-governance.md`
- `docs/founder-delivery-entry-contract.md`
- `docs/features/approved/tos-access-control.md`
- `docs/features/approved/center-identity.md`
- `docs/adr/0008-r2-media-foundation.md`

## Registry note

`afterwork-experience` remains registered as `PROPOSAL_ONLY`. Prototype work is evidence only until Founder approval, technical readiness, and registered implementation handoff.
