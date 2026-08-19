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
- `pino-team-os` is the internal operational surface;
- both surfaces eventually consume canonical Afterwork contracts from `pino-core`;
- the old `pino-web` prototype PR is superseded historical evidence and must not become production architecture.

### Booking commercial model

Afterwork v1 uses a **light-deposit reservation model** rather than immediate confirmed booking with payment at PINO.

```text
select published session
        ↓
create temporary seat hold
        ↓
HOLDING
        ↓ deposit verified
CONFIRMED
   ├──→ CANCELLED
   ├──→ ATTENDED
   └──→ NO_SHOW

HOLDING ── hold expires / payment not completed ──→ EXPIRED
```

Approved rules:

- a seat is fully confirmed only after the required deposit is verified;
- `HOLDING` consumes capacity for a bounded canonical hold window;
- expiry moves the booking to `EXPIRED` and releases its capacity;
- deposit amount is not a global Afterwork constant; it is resolved from session/offering commercial terms and snapshotted at booking time;
- exact hold duration, deposit defaults, refund/cancellation policy, and payment provider remain separate decisions;
- client-declared payment success is never sufficient authority to confirm a booking.

### Domain ownership: bounded customer + shared sessions

Founder approved the following v1 architecture on 2026-08-19:

1. **Afterwork Customer is a bounded Afterwork identity.**
   - Core does not currently expose a generic canonical Person entity suitable for adults.
   - An adult Afterwork participant MUST NOT be coerced into `parents` or `students` merely to reuse youth-domain infrastructure.
   - `afterwork_customers` is therefore the canonical v1 participant/customer identity for this bounded context.
   - Matching phone/email values do not silently merge an Afterwork customer with a PINO Parent. A future explicit identity-link contract may relate them without rewriting historical Afterwork identity.

2. **Afterwork reuses the shared Core `sessions` scheduling kernel.**
   - Time window, booking window, capacity, lifecycle, versioning, and center-local scheduling are shared scheduling semantics.
   - Shared `sessions` should gain an Afterwork delivery discriminator through an explicit Core migration rather than creating a second scheduling engine.
   - Afterwork-specific offering/commercial/facilitator metadata belongs in an Afterwork-owned detail record keyed by `session_id`.

3. **Afterwork does not reuse youth `bookings`, booking access decisions, or Open Studio capacity-hold rows.**
   - Current youth `bookings` requires `student_id` and educational actor/access semantics.
   - Current Open Studio capacity holds are tied to public registration and quantity `1`.
   - Afterwork parties may consume multiple seats and use deposit/payment lifecycle semantics, so Afterwork owns its booking/capacity-allocation model while referencing the shared session.

This is the intended modular-monolith boundary: reuse genuinely shared scheduling infrastructure; keep customer, commercial booking, and journey semantics bounded to Afterwork.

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
- Booking creation resolves or creates an Afterwork Customer without silently creating Parent/Student identity.
- The booking UX communicates clearly that a seat is **held, not confirmed**, until deposit completion.
- Successful trusted deposit verification changes the booking to `CONFIRMED` and returns a durable booking reference.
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
- **Sessions** — create/edit/publish/cancel shared sessions from curated Afterwork offerings.
- **Bookings** — public + manual bookings in one Afterwork lifecycle view.
- **Check-in** — fast mobile-first attendance for confirmed Afterwork bookings.
- **Piano Journeys** — journey progress and fulfillment state.
- **Catalog** — collections/offerings according to eventual permissions.

A staff-created booking follows the same canonical lifecycle unless a separately authorized override is approved later. Public and staff surfaces MUST share one canonical state.

## Domain Rules

1. Core is the intended canonical owner for durable Afterwork state once approved and implemented.
2. `sessions` is the shared scheduling kernel; Afterwork-specific session metadata is bounded detail keyed by shared `session_id`.
3. Collection is curation metadata, not progression or entitlement.
4. Acrylic does not require Journey progression.
5. A Piano Song Journey belongs to an Afterwork Customer + Piano offering.
6. An Afterwork adult MUST NOT be represented as a Student merely to reuse youth booking tables.
7. Family participation MUST NOT implicitly create Parent/Student identity.
8. Same phone/email does not itself authorize or silently merge cross-domain identity.
9. Afterwork booking/capacity allocation is bounded to Afterwork and references a shared session.
10. Capacity is canonical server-side state.
11. `HOLDING` consumes `seat_count` until canonical expiry; `EXPIRED` releases it.
12. Live Afterwork seat consumption is the sum of eligible `HOLDING` and `CONFIRMED` allocations, plus terminal attended/no-show history only where the session has already completed; implementation must define the exact query without double counting.
13. `CONFIRMED` requires successful satisfaction of the required deposit obligation unless an explicitly authorized override is approved later.
14. Deposit and applicable commercial terms are snapshotted; later pricing changes do not rewrite historical obligations.
15. Published sessions may be public; draft/internal fields remain private.
16. Phone, email, slugs, URLs, provider IDs, and booking references are not authorization credentials.
17. Weekend-centric presentation is not a hard-coded Saturday/Sunday invariant.
18. Production public host is `afterwork.pinohouse.art`.

## Proposed v1 persistence shape — proposal evidence, not migration authority

The following shape translates the approved ownership boundary into a concrete design target. Names may still change during technical handoff, but implementations must preserve the semantics.

### Shared session kernel

Existing Core `sessions` remains canonical for:

- `id`
- `starts_at`, `ends_at`
- `booking_opens_at`, `booking_closes_at`
- `capacity`
- `status`
- `version`
- timestamps

Proposed shared-kernel change:

- explicitly support `delivery_kind = 'afterwork'` through a reviewed migration.

Do not place Afterwork offering, price, deposit, party, customer, or Piano Journey fields directly on the generic session table.

### `afterwork_collections`

Proposed fields:

- `id`
- `experience_kind`: `acrylic | piano`
- `name`
- `slug`
- `description`
- `mood`
- `cover_media_id` nullable
- `status`: `draft | published | archived`
- `sort_order`
- timestamps/version where mutable

### `afterwork_offerings`

Proposed fields:

- `id`
- `collection_id`
- `experience_kind`: `acrylic | piano`
- `title`
- `slug`
- `subtitle` nullable
- `description`
- `mood`
- `difficulty_label` nullable
- `default_duration_minutes` nullable
- `family_friendly_default`
- `cover_media_id` nullable
- `status`: `draft | published | archived`
- timestamps/version

Offering semantics:

- Acrylic offering = painting/theme.
- Piano offering = song.

### `afterwork_session_details`

One-to-one with shared `sessions` for `delivery_kind='afterwork'`.

Proposed fields:

- `session_id` PK/FK -> shared `sessions.id`
- `offering_id`
- `family_friendly`
- `price_amount_minor`
- `currency` (v1 expected `VND`, but do not encode currency by column name)
- `deposit_amount_minor`
- facilitator reference once canonical staff/actor linkage is resolved
- optional public note / internal note boundaries defined separately
- timestamps/version if mutable independently

Commercial numbers here define current session terms. Booking creation snapshots the values it relies on.

### `afterwork_customers`

Proposed fields:

- `id`
- `display_name`
- `status`: `active | disabled`
- `created_at`, `updated_at`
- `version`

Contact data should be normalized as bounded contact identifiers rather than making phone number the identity key.

### `afterwork_customer_contacts`

Proposed fields:

- `id`
- `customer_id`
- `kind`: `phone | email`
- `normalized_value`
- `display_value`
- `is_primary`
- `created_at`
- `revoked_at` nullable

Rules:

- normalized contact can be used for deterministic lookup within Afterwork;
- a contact match may support reuse of an existing Afterwork Customer according to a defined resolver;
- it does not imply Parent/Student identity linkage or authentication.

### `afterwork_bookings`

Proposed fields:

- `id`
- `session_id` -> shared session
- `customer_id`
- `adult_count`
- `child_count`
- `seat_count`
- `status`: `holding | confirmed | expired | cancelled | attended | no_show`
- `holding_expires_at`
- `price_amount_minor_snapshot`
- `deposit_amount_minor_snapshot`
- `currency_snapshot`
- `public_reference` unique presentation identifier
- `source`: `public | staff`
- `created_request_id`
- lifecycle timestamps
- `version`

Rules:

- `seat_count > 0` and must equal the approved party-seat calculation for v1;
- hold creation + capacity validation + booking insert must be atomic;
- live eligible seat allocations must not exceed shared session capacity;
- expired/cancelled rows remain historical and are not deleted to free capacity;
- customer/contact uniqueness is not a substitute for idempotency.

### Deposit/payment boundary

Provider-neutral design target:

- booking snapshot states what deposit is owed;
- a separate payment/deposit record stores provider-neutral obligation/verification state and external provider references;
- provider callbacks/events are deduplicated and provenance-retained;
- only a trusted Core command may transition a booking from `holding` to `confirmed` after verified payment evidence;
- payment-provider selection is deployment/integration detail and must not leak into Afterwork domain identity or booking primary keys.

Exact table names for payment records remain unresolved until provider/adapter contract review.

### Future explicit cross-domain identity link

Not required for v1. A future platform identity-link record may associate an `afterwork_customer_id` with an existing Parent/Person identity after explicit evidence and rules. It must not retroactively mutate historical booking ownership or be inferred from phone equality alone.

## Proposed API contract — proposal evidence, not runtime authority

The goal is to keep `pino-afterwork` and TOS thin and converge public/manual flows on the same Core commands.

### Public reads

Candidate routes/commands:

- `GET /afterwork/catalog`
  - published collections + offerings only;
- `GET /afterwork/sessions?from=&to=`
  - published/open Afterwork sessions with bounded public offering/session fields and calculated availability;
- `GET /afterwork/sessions/:sessionId`
  - one public session detail.

### Public booking mutations

Candidate flow:

1. `POST /afterwork/bookings/holds`
   - input: session, party counts, contact/name, idempotency key;
   - Core resolves/reuses bounded Afterwork Customer, validates session/capacity, snapshots terms, creates `holding` booking atomically;
   - output includes booking public reference, `holding_expires_at`, deposit obligation summary, and next payment action descriptor.

2. Payment adapter/provider interaction occurs outside client authority.

3. Trusted Core payment-confirmation command/callback:
   - deduplicates provider event;
   - verifies obligation and eligible hold;
   - transitions to `confirmed` atomically or returns a reconciliation outcome if the hold is no longer eligible.

4. `GET /afterwork/bookings/:publicReference/status`
   - bounded status surface; possession of a public reference alone must not expose contact/private data.

### Staff/TOS mutations

Candidate protected commands:

- create/update/publish/cancel Afterwork session using shared session + Afterwork detail transaction boundary;
- create manual booking hold through the same booking service used by public flow;
- cancel eligible booking;
- record attendance/no-show;
- update Piano Journey progress;
- manage catalog according to registered permissions.

Staff UI must not bypass shared session lifecycle or Afterwork capacity/payment rules by writing tables directly.

## UX Implications

### Public

- Adult editorial/tactile visual language; no child-centric gamification.
- Acrylic = daylight/warm/tactile; Piano Spa = dusk/night/cinematic within one brand.
- Availability appears early.
- Booking feels like reserving an experience, not educational enrollment.
- Flow: session -> party/contact -> temporary hold -> deposit -> confirmation.
- UI visibly distinguishes **Seat held** from **Booking confirmed**.
- Family-friendly is an attribute, not a separate product branch.

### TOS

- Staff should understand what runs, occupancy, active holds, confirmed seats, and needed actions within seconds.
- Catalog and Session are distinct concepts.
- Check-in operates only on eligible booking states.
- UI visibility is never the authorization boundary.

### Prototype evidence

Current mock evidence:

- public: `vmtct/pino-afterwork` draft PR #1 at root `/`; CI passes TypeScript + static build;
- staff: `vmtct/pino-team-os` draft PR #31 at `/afterwork-prototype`;
- superseded: `pino-web` PR #18, closed unmerged.

Prototype state is non-canonical and introduces no runtime payment behavior.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Founder-approved v1 boundary:

- Core module: `afterwork` owns Afterwork catalog, customer, booking, journey, and Afterwork-specific session detail semantics;
- shared Core `sessions` owns generic scheduling/capacity window/lifecycle semantics;
- `afterwork_customers` is the bounded adult identity for v1;
- youth `parents`, `students`, youth `bookings`, access decisions, and Open Studio capacity holds are not reused as Afterwork customer/booking truth;
- `pino-afterwork` and TOS are application surfaces only.

**Decision status: RESOLVED for v1 product architecture.** Migration/table names and exact repository interfaces remain technical handoff details, not product ambiguity.

### F2. Access Control, Actor Context, and Trust Zone

Actors:

- anonymous visitor: browse published content and initiate booking hold;
- Afterwork customer: bounded contact/booking context in v1; authenticated self-service not required;
- authorized operator: operational reads, manual holds/bookings, check-in, allowed journey updates;
- manager/founder: session/catalog management according to future permission registration;
- trusted payment integration/system actor: may confirm deposit only through validated server-side contract.

Candidate permission vocabulary remains proposal-only:

- `afterwork.read`
- `afterwork.booking.operate`
- `afterwork.session.manage`
- `afterwork.catalog.manage`
- `afterwork.journey.operate`

Protected TOS mutations require canonical server authorization. Payment confirmation MUST NOT trust client-declared success.

Status: **IN_PROGRESS**, dependent on TOS Access Control registration/integration.

### F3. Lifecycle and Time

- Collection/Offering: `draft | published | archived`.
- Shared Session: existing shared lifecycle, with Afterwork delivery kind added explicitly.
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

`holding_expires_at` is explicit canonical time. Historical rows are retained. Center-local display uses canonical center time; timestamps remain unambiguous.

Status: **IN_PROGRESS** only for exact hold TTL/refund/late-payment policy; lifecycle states themselves are approved.

### F4. Mutation Safety, Idempotency, and Concurrency

- hold creation and multi-seat capacity allocation are atomic;
- total eligible live Afterwork seat consumption never exceeds shared session capacity;
- expiry releases capacity deterministically under concurrency;
- hold creation and payment-confirmation commands are idempotent;
- a payment confirmation after invalid/expired hold follows explicit reconciliation behavior and never silently overbooks;
- provider callbacks are deduplicated by stable provider event/payment identity;
- pricing/deposit obligations are snapshotted before external payment begins;
- state + materially required audit share a protected transaction boundary where divergence would make the operation unexplainable.

Status: **IN_PROGRESS** pending exact persistence/payment adapter handoff.

### F5. Audit and Change Provenance

Material audit candidates:

- session publish/cancel/capacity changes;
- staff manual booking/cancellation/authorized override if later approved;
- trusted deposit confirmation/reconciliation and staff corrections;
- attendance/no-show corrections;
- Piano Journey correction;
- reward/vinyl/NFC fulfillment changes;
- catalog publish/archive if Core-owned.

Normal public hold creation/expiry is canonical domain history and need not be duplicated into privileged audit solely for volume. Payment provenance must remain traceable without exposing secrets.

Status: **IN_PROGRESS**.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- bounded Afterwork adult identity is not Student/Parent identity;
- same phone/email does not silently merge domains;
- Acrylic has no required Journey;
- shared session capacity is canonical;
- Afterwork booking owns multi-seat allocation and light-deposit lifecycle;
- public/manual flows converge on the same Core booking service;
- `HOLDING` is not `CONFIRMED`;
- trusted deposit success is required for normal confirmation;
- historical commercial obligation is snapshotted;
- protected TOS actions require server authorization.

#### `POLICY` candidates not yet approved

- default hold duration;
- cancellation/refund window;
- default deposit rule by product/collection.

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
- payment-provider endpoint/secrets;
- environment/D1/analytics configuration.

Status: **IN_PROGRESS** for remaining commercial policy choices.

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

Public responses expose bounded information only. TOS must never show confirmed success when Core/payment verification did not commit it. Logs redact unnecessary contact/payment data and use correlation IDs.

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
- booking visibly demonstrates `HOLDING -> deposit -> CONFIRMED`;
- bounded Afterwork Customer + shared Session architecture is preserved;
- public/TOS prototypes assume one future Core state.

Before runtime implementation approval:

- exact hold-duration semantics and late-payment reconciliation are approved;
- deposit commercial configuration defaults/ownership are approved;
- payment provider/adapter contract is specified or explicitly deferred behind provider-neutral interface;
- canonical permissions/scopes are registered;
- concurrency/idempotency invariants are made testable in the handoff;
- audit taxonomy is finalized;
- public/private API exposure is finalized;
- Media contract is confirmed;
- technical handoff exists before `READY_FOR_CODEX`.

## Non-goals

- Child membership/Open Studio/Premium/trial entitlements.
- Automatically turning family guests into Students.
- Creating a generic Person model as a prerequisite for Afterwork v1.
- Generic workflow/commerce/payment platform.
- Full CRM/marketing automation.
- Forcing Acrylic into Piano progression.
- Production deployment from prototype work.
- Serving production Afterwork under `pinohouse.art/afterwork`.

## Technical Readiness

Current state: **PROPOSAL_ONLY**.

Resolved product/architecture decisions:

1. adult identity boundary: **bounded `afterwork_customers`**;
2. scheduling ownership: **shared Core `sessions` kernel + bounded Afterwork session detail**;
3. booking ownership: **bounded Afterwork booking/capacity semantics; do not reuse youth booking/access tables**;
4. public surface: **`pino-afterwork` at `afterwork.pinohouse.art`**;
5. commercial lifecycle: **light deposit with `HOLDING -> CONFIRMED`, expiry releases seats**.

Remaining blockers/prerequisites:

1. approve exact hold TTL, cancellation/refund, and late-payment behavior;
2. specify deposit configuration defaults/ownership;
3. choose or abstract payment-provider integration;
4. complete Access Control permission/scope registration;
5. finalize audit taxonomy and public/private contracts;
6. confirm Media reuse for offering artwork and performance/NFC assets;
7. produce runtime handoff only after Founder approval and completed F1-F7 review.

## Related

- `docs/platform-foundations.md`
- `docs/feature-governance.md`
- `docs/founder-delivery-entry-contract.md`
- `docs/features/approved/tos-access-control.md`
- `docs/features/approved/center-identity.md`
- `docs/adr/0008-r2-media-foundation.md`

## Registry note

`afterwork-experience` remains registered as `PROPOSAL_ONLY`. Prototype work is evidence only until Founder approval, technical readiness, and registered implementation handoff.
