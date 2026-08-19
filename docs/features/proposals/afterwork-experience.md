---
title: PINO Afterwork Experience
document_type: FEATURE_SPEC
feature_id: afterwork-experience
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Founder-approved product decisions plus technical proposal; not runtime implementation authority
surfaces: pino-core, pino-team-os, pino-afterwork
related_adrs:
code_modules:
---

# PINO Afterwork Experience

## Intent

PINO Afterwork is a weekend creative retreat for adults, not an adult art school or piano course.

Shared promise:

`Pause -> Create -> Feel better -> Take something meaningful home.`

Branches:

1. **Acrylic Afternoon** — curated painting/theme, normally completed in one session and taken home.
2. **Piano Spa** — song-first restorative piano, with optional Song Journey toward performance + vinyl/NFC release.

Selected sessions may be family-friendly, but adults remain participants rather than accompanying parents.

## Founder-approved product and architecture decisions

### Public surface

- dedicated application/repository: **`pino-afterwork`**;
- production hostname: **`afterwork.pinohouse.art`**;
- root experience served at `/`, not `pinohouse.art/afterwork`;
- `pino-team-os` is the staff operational surface;
- durable Afterwork truth belongs in `pino-core`;
- the superseded `pino-web` prototype remains historical evidence only.

### Product branches

- Acrylic and Piano share Catalog -> Offering -> Session -> Booking shell.
- Collection is discovery/curation, never curriculum or entitlement.
- Acrylic does not get a Journey merely for symmetry.
- Piano may have a Song Journey with semantic progress.

### Identity and ownership boundary

Founder approved **bounded customer + shared sessions** on 2026-08-19.

- `afterwork_customers` is the canonical bounded adult identity for Afterwork v1.
- Adults MUST NOT be coerced into youth `parents` or `students`.
- Same phone/email MUST NOT silently merge Afterwork identity with Parent/Student identity.
- Future explicit identity linking may associate domains without rewriting historical booking ownership.
- Core shared `sessions` remains the scheduling kernel for date/time, booking windows, capacity, lifecycle, versioning and center-local time.
- Afterwork-specific session metadata is bounded detail keyed by shared `session_id`.
- Afterwork MUST NOT reuse youth `bookings`, booking access decisions, or Open Studio capacity-hold rows.
- Afterwork owns multi-seat booking, deposit, payment-reconciliation and Journey semantics while referencing shared sessions.

### Light-deposit commercial model

Founder approved a light-deposit model instead of immediate confirmation.

```text
select published session
        |
        v
create bounded hold
        |
        v
HOLDING -- deposit verified --> CONFIRMED
   |                            |   |   |
   |                            |   |   +--> NO_SHOW
   |                            |   +------> ATTENDED
   |                            +----------> CANCELLED
   |
   +-- 15-minute TTL --> EXPIRED
```

Approved launch policy:

- **Hold TTL:** 15 minutes from canonical hold creation.
- `holding_expires_at` is stored explicitly; UI timers are presentation only.
- `HOLDING` consumes the booking's `seat_count` until expiry/cancellation/confirmation.
- `CONFIRMED` requires trusted deposit verification; client-declared payment success is never authority.
- **Launch deposit prefill:** 100,000 VND per seat in TOS.
- Deposit remains **configurable per session before publish**; 100k is a launch default, not a universal invariant.
- Session price + deposit terms are snapshotted into the booking before external payment begins.
- **Customer cancellation >=24h before session start:** refund 100% of deposit paid.
- **Customer cancellation <24h before session start:** deposit non-refundable.
- **No-show:** deposit non-refundable.
- **PINO cancels session:** refund 100% of deposit paid.

### Late payment reconciliation

Payment arriving after a booking is already `EXPIRED` MUST NOT silently confirm or overbook.

Core behavior:

1. Verify/dedupe trusted payment evidence.
2. Atomically attempt to reacquire the booking's full `seat_count` against the shared session.
3. Reacquisition is allowed only if the session is still eligible for booking/confirmation and enough capacity remains.
4. If reacquisition succeeds, transition the booking from the expired-payment reconciliation path to `CONFIRMED` and retain provenance explaining the late confirmation.
5. If reacquisition fails, booking stays non-confirmed and payment enters **reconciliation with refund obligation**.
6. Staff/TOS sees the reconciliation item; the customer is never shown as confirmed merely because money arrived.

The exact payment provider remains deliberately abstracted behind a provider-neutral adapter.

## Behavior

### Public discovery

- Show upcoming weekend sessions near the top.
- Browse by branch, collection, offering and dated session.
- Acrylic offering = painting/theme.
- Piano offering = song.
- Public session fields include offering, date/time, duration, price/deposit presentation, availability and family-friendly status where relevant.

### Public booking

- No youth account, membership or educational enrollment required.
- Party can include one adult, multiple adults or family where session allows it.
- Contact + party details are collected before creating a hold.
- Core resolves/reuses an Afterwork Customer only within the bounded Afterwork identity rules.
- Hold creation validates multi-seat capacity atomically.
- Public UX must visibly distinguish **Seat held** from **Booking confirmed**.
- Hold response includes public booking reference, `holding_expires_at`, commercial snapshot and payment next action.
- Expired holds stop consuming capacity.
- Late payment follows reconciliation rules above.

### Acrylic Afternoon

- Experience loop: `pick -> paint -> finish -> take home`.
- No required progression.
- Launch prototype catalog: four collections x four paintings: Slow Living, Botanical Escape, Postcards, After Rain.
- Catalog membership does not mean an offering is scheduled every weekend.

### Piano Spa

- Single sessions are bookable.
- Optional Song Journey belongs to Afterwork Customer + Piano offering.
- Proposed semantic stages: `melody -> two_hands -> dynamics -> expression -> performance`.
- Session count is song/journey-specific, not a global fixed curriculum.
- Completion may lead to sleeve, obi, vinyl, performance recording and NFC release; exact fulfillment lifecycle remains separate readiness work.

### Staff operations

TOS exposes operational workflows, not raw tables:

- **This Weekend** — sessions, confirmed seats, live 15m holds, reconciliation/refund attention.
- **Sessions** — create/edit/publish/cancel shared session + Afterwork detail as one protected operation.
- **Bookings** — public/manual bookings in one lifecycle.
- **Check-in** — only eligible confirmed bookings.
- **Piano Journeys** — semantic progress and artifact fulfillment.
- **Catalog** — collections/offerings under eventual registered permissions.

A staff-created booking uses the same Core booking service and commercial lifecycle unless a future explicit override contract is approved.

## Domain rules

1. Core is canonical for durable Afterwork state.
2. Shared `sessions` owns generic scheduling and capacity ceiling.
3. Afterwork owns session detail, catalog, customer, booking, deposit/payment reconciliation and Journey semantics.
4. Collection is curation metadata, not access/progression.
5. Acrylic has no required Journey.
6. Afterwork adult identity is not Student/Parent identity.
7. Family participation does not create Parent/Student relationships.
8. Contact equality is not cross-domain identity authority.
9. Multi-seat hold creation + capacity validation + booking persistence is atomic.
10. Live Afterwork seat allocation is computed from eligible booking states without double counting.
11. `HOLDING` consumes `seat_count` only until canonical expiry/cancellation/confirmation.
12. `EXPIRED` does not consume capacity.
13. `CONFIRMED` requires trusted deposit satisfaction under normal flow.
14. Late payment never silently overbooks; it reacquires capacity or enters reconciliation/refund.
15. Commercial terms are snapshotted; later session edits do not rewrite historical obligations.
16. Public/manual flows converge on one booking lifecycle.
17. Published session data may be public; internal fields remain private.
18. Phone/email/slugs/provider refs/public booking refs are not authorization credentials.
19. Weekend presentation does not hard-code Saturday/Sunday as a domain invariant.
20. Production public host is `afterwork.pinohouse.art`.

## Proposed v1 persistence shape — proposal evidence only

### Shared `sessions`

Reuse existing Core session fields for:

- `id`
- starts/ends
- booking opens/closes
- capacity
- status
- version
- timestamps

Reviewed migration should explicitly support Afterwork as a delivery kind. Do not place offering, customer, price, deposit or Journey fields directly on the generic session table.

### `afterwork_collections`

Candidate fields:

- `id`
- `experience_kind: acrylic | piano`
- `name`, `slug`, `description`, `mood`
- `cover_media_id` nullable
- `status: draft | published | archived`
- sort order, timestamps, version

### `afterwork_offerings`

Candidate fields:

- `id`, `collection_id`
- `experience_kind`
- `title`, `slug`, optional subtitle
- description/mood/difficulty label
- default duration
- family-friendly default
- cover media
- `status: draft | published | archived`
- timestamps/version

### `afterwork_session_details`

One-to-one with shared session where delivery kind is Afterwork.

Candidate fields:

- `session_id` PK/FK
- `offering_id`
- `family_friendly`
- `unit_price_amount_minor`
- `unit_deposit_amount_minor`
- `currency`
- facilitator reference once canonical staff linkage is resolved
- bounded public/internal notes
- timestamps/version if independently mutable

Launch TOS prefill for `unit_deposit_amount_minor` is 100,000 VND. Staff/Founder may edit before publish.

### `afterwork_customers`

Candidate fields:

- `id`
- `display_name`
- `status: active | disabled`
- timestamps/version

### `afterwork_customer_contacts`

Candidate fields:

- `id`, `customer_id`
- `kind: phone | email`
- normalized/display values
- primary flag
- created/revoked timestamps

Contacts support bounded lookup, not cross-domain merge or authentication.

### `afterwork_bookings`

Candidate fields:

- `id`, `session_id`, `customer_id`
- `adult_count`, `child_count`, `seat_count`
- `status: holding | confirmed | expired | cancelled | attended | no_show`
- `holding_expires_at`
- `unit_price_amount_minor_snapshot`
- `unit_deposit_amount_minor_snapshot`
- `total_price_amount_minor_snapshot`
- `deposit_due_amount_minor_snapshot`
- `currency_snapshot`
- unique `public_reference`
- `source: public | staff`
- `created_request_id`
- lifecycle timestamps
- version

Rules:

- `seat_count > 0` and matches v1 party-seat calculation.
- Hold expiry is exactly creation instant + 15 minutes unless future effective-dated policy supersedes it.
- Snapshot totals are determined before payment begins.
- Expired/cancelled history is retained.

### Payment/deposit records

Provider-neutral record should capture:

- booking/obligation reference
- amount/currency
- state such as pending/verified/refund_required/refunded/failed as appropriate to adapter design
- provider + external payment reference
- provider event identity for dedupe
- received/verified/reconciled timestamps
- reconciliation/refund provenance

Provider choice must not leak into booking/customer primary keys.

## Proposed Core contract — proposal evidence only

### Public reads

- `GET /afterwork/catalog`
- `GET /afterwork/sessions?from=&to=`
- `GET /afterwork/sessions/:sessionId`

Only published/public fields are returned.

### Hold creation

`POST /afterwork/bookings/holds`

Input candidate:

- session id
- adult/child party counts
- name/contact
- idempotency key

Core atomically:

1. validates published/open session;
2. resolves/creates bounded customer;
3. computes `seat_count`;
4. checks live capacity;
5. snapshots price/deposit terms;
6. creates booking in `holding` with `holding_expires_at = created_at + 15m`;
7. returns public ref + expiry + payment next action descriptor.

### Trusted payment verification

Provider callback/system command:

- validates trust/signature according to adapter;
- deduplicates provider event;
- validates obligation amount/currency;
- if hold still eligible: confirms atomically;
- if hold expired: runs late-payment reacquisition;
- if reacquisition fails: records refund-required reconciliation, does not confirm.

### Booking status

`GET /afterwork/bookings/:publicReference/status`

Returns bounded status/payment-next-step information only. Public reference possession alone must never disclose private contact data.

### Cancellation/refund commands

Core cancellation command calculates policy from session start + canonical cancellation time:

- customer cancellation >=24h: refund-required for full deposit paid;
- customer cancellation <24h: cancel booking, no deposit refund;
- no-show: no deposit refund;
- PINO/session cancellation: full deposit refund-required.

Public self-service cancellation requires a secure authorization/token contract and is not implied by the public reference alone. TOS cancellation is protected by Access Control.

### Staff/TOS commands

Protected commands should cover:

- create/update/publish/cancel Afterwork session;
- manual booking hold through same booking service;
- booking cancellation;
- payment reconciliation/refund operations permitted by eventual contract;
- attendance/no-show;
- Piano Journey progress;
- catalog operations.

No app writes Afterwork tables directly.

## Platform Foundations Review

### F1 — Domain Authority and Identity

**RESOLVED for v1 architecture.**

- bounded `afterwork_customers`;
- shared Core sessions;
- bounded Afterwork booking/payment/Journey;
- app surfaces are non-canonical.

### F2 — Access, Actor Context and Trust

Actors:

- anonymous visitor: public reads + hold initiation;
- bounded customer context: no account required for MVP;
- authorized operator: operational reads/manual booking/check-in;
- manager/founder: session/catalog management;
- trusted payment system actor: payment verification/reconciliation only through server contract.

Candidate permissions remain proposal vocabulary until registered:

- `afterwork.read`
- `afterwork.booking.operate`
- `afterwork.session.manage`
- `afterwork.catalog.manage`
- `afterwork.journey.operate`
- payment reconciliation may either fall under booking operations or receive a narrower permission during Access Control review.

Server-side authorization is mandatory for protected actions. UI visibility is never authorization.

Status: **IN_PROGRESS** pending permission registry/scope integration.

### F3 — Lifecycle and Time

Booking lifecycle states are approved.

Approved time policy:

- hold TTL = 15 minutes;
- customer refund threshold = 24 hours before session start;
- canonical timestamps determine policy, not client clocks.

Late-payment reconciliation behavior is approved as defined above.

**Decision status: RESOLVED for v1 product policy.** Exact storage/cleanup implementation remains handoff detail.

### F4 — Mutation Safety and Idempotency

Required invariants:

- hold + multi-seat allocation atomic;
- live allocations never exceed shared session capacity;
- idempotent hold creation;
- idempotent payment verification/provider event processing;
- atomic late-payment reacquisition;
- no confirmation when reacquisition fails;
- snapshot commercial terms before payment;
- state + materially required audit/reconciliation effects share protected transaction boundaries.

Status: **READY FOR TECHNICAL HANDOFF DETAIL**, not runtime-authorized yet.

### F5 — Audit and Provenance

Material audit candidates:

- session publish/cancel/capacity change;
- staff/manual booking cancellation or correction;
- payment verification, late-payment reacquisition and reconciliation/refund correction;
- attendance/no-show correction;
- Piano Journey correction;
- artifact fulfillment change;
- catalog publish/archive if Core-owned.

Normal public hold creation/expiry is domain history and need not be duplicated into privileged audit solely for volume. Payment event provenance must be durable and dedupable.

Status: **IN_PROGRESS** pending final event taxonomy.

### F6 — Policy, Config and Decision Ownership

#### INVARIANT

- bounded adult identity, not youth identity;
- no silent cross-domain contact merge;
- Acrylic has no Journey requirement;
- shared session capacity is canonical;
- Afterwork booking owns multi-seat allocation;
- `HOLDING` != `CONFIRMED`;
- trusted deposit verification required for normal confirmation;
- late payment never silently overbooks;
- historical commercial terms are snapshotted;
- protected actions require server authorization.

#### FOUNDER POLICY — APPROVED

- hold TTL = 15 minutes;
- launch TOS deposit prefill = 100,000 VND / seat, editable before publish;
- customer cancel >=24h -> 100% deposit refund;
- customer cancel <24h -> no deposit refund;
- no-show -> no deposit refund;
- PINO cancel -> 100% deposit refund;
- late payment after expiry -> atomically reacquire capacity or enter refund-required reconciliation.

These policies should enter Policy Center only if the platform requires effective-dated/history semantics. Until then, implementation must still preserve the policy version/evidence necessary to explain historical bookings.

#### OPERATIONAL DECISION

- active weekend offerings;
- session date/time/capacity/facilitator;
- actual session price and deposit value before publish;
- family-friendly flag;
- publish/cancel;
- manual booking/internal notes.

#### DEPLOYMENT CONFIG

- Afterwork hostname;
- Core service binding/base URL;
- payment adapter endpoints/secrets;
- environment/D1/analytics config.

**Decision status: RESOLVED for current launch policy.**

### F7 — Errors and Observability

Stable outcomes should include:

- session unavailable/closed/full;
- invalid party/contact;
- hold created/expired;
- payment pending/failed/not verified;
- late payment reacquired and confirmed;
- late payment refund-required reconciliation;
- booking conflict/retry;
- duplicate/replayed command handled idempotently;
- dependency unavailable.

Logs use correlation IDs and redact unnecessary contact/payment data. TOS/public surfaces never claim success if Core did not commit it.

Status: **IN_PROGRESS** pending final error codes/telemetry mapping.

## Prototype evidence

- `vmtct/pino-afterwork` draft PR #1 — dedicated root public surface; CI validates typecheck/build.
- `vmtct/pino-team-os` draft PR #31 — staff operational prototype.
- `pino-web` PR #18 — closed unmerged, superseded historical evidence.

Prototype UI may display approved policy values but remains non-canonical and performs no payment/Core writes.

## Acceptance criteria

Founder/product approval evidence should show:

- adult-first Acrylic + Piano positioning;
- weekend availability early;
- 4x4 Acrylic catalog and no Acrylic Journey requirement;
- optional Piano Journey;
- bounded customer + shared session architecture;
- 15-minute hold visibly distinct from confirmation;
- configurable session deposit with 100k/seat launch prefill;
- 24h cancellation/refund rule;
- late-payment reconciliation without overbooking;
- TOS operational visibility for holds, confirmation, expiry and reconciliation;
- one future canonical Core state for public and staff surfaces.

Before runtime implementation:

- register Access Control permissions/scopes;
- finalize audit taxonomy;
- finalize stable API/error contract;
- confirm Media reuse;
- define provider-neutral payment adapter contract sufficiently for implementation;
- produce registered technical handoff before `READY_FOR_CODEX`.

## Non-goals

- youth membership/Open Studio/Premium/trial entitlements;
- generic Person model as prerequisite;
- automatic Parent/Student creation from family guests;
- generic commerce/workflow platform;
- full CRM/marketing automation;
- forcing Acrylic into Piano progression;
- production deployment from prototype work;
- production route under `pinohouse.art/afterwork`.

## Technical readiness

Current state: **PROPOSAL_ONLY**.

Resolved product/architecture decisions:

1. dedicated `pino-afterwork` public surface;
2. bounded `afterwork_customers`;
3. shared Core sessions + bounded Afterwork session detail;
4. bounded Afterwork booking/capacity/payment semantics;
5. light-deposit lifecycle;
6. 15-minute hold TTL;
7. 100k/seat launch deposit prefill, configurable per session;
8. 24-hour refund threshold;
9. late-payment reacquire-or-refund reconciliation.

Remaining prerequisites are technical/governance integration rather than unresolved product model:

1. Access Control registration;
2. audit taxonomy;
3. stable API/error/observability contract;
4. Media reuse confirmation;
5. provider-neutral payment adapter handoff;
6. final Founder approval + registered implementation handoff.

## Related

- `docs/platform-foundations.md`
- `docs/feature-governance.md`
- `docs/founder-delivery-entry-contract.md`
- `docs/features/approved/tos-access-control.md`
- `docs/features/approved/center-identity.md`
- `docs/adr/0008-r2-media-foundation.md`

## Registry note

`afterwork-experience` remains registered as `PROPOSAL_ONLY`. No migration/runtime implementation is authorized until governance readiness and handoff are complete.
