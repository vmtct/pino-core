---
title: PINO Afterwork Experience
document_type: FEATURE_SPEC
feature_id: afterwork-experience
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: APPROVED_NOT_IMPLEMENTATION_READY
canonical_repo: pino-core
authority: Founder-approved v1 product and architecture authority; implementation remains blocked until deployed prototype review and registered handoff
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

## Founder-approved decisions

### Public delivery

- dedicated app/repo: **`pino-afterwork`**;
- production host: **`afterwork.pinohouse.art`**;
- root experience at `/`;
- `pino-team-os` is the internal staff surface;
- durable truth belongs in `pino-core`;
- superseded `pino-web` prototype is historical evidence only.

### Product model

- Acrylic and Piano share `Catalog -> Offering -> Session -> Booking` shell.
- Collection is discovery/curation, never curriculum or entitlement.
- Acrylic has no Journey requirement.
- Piano may have a Song Journey with semantic progress.

### Identity + domain ownership

Founder approved **bounded customer + shared sessions** on 2026-08-19.

- `afterwork_customers` is the bounded adult identity for Afterwork v1.
- Adults MUST NOT be coerced into youth `parents` / `students`.
- Same phone/email MUST NOT silently merge Afterwork identity with another domain.
- Future explicit identity links may relate identities without rewriting historical booking ownership.
- Core shared `sessions` is reused for generic starts/ends, booking window, capacity ceiling, lifecycle and versioning.
- Afterwork-specific session context is held in `afterwork_session_details` keyed by shared `session_id`.
- Youth `bookings`, booking access decisions and Open Studio capacity-hold rows are not reused.
- Afterwork owns multi-seat booking, commercial snapshots, deposit/payment reconciliation and Piano Journey semantics.

### Light-deposit launch policy

```text
HOLDING -- trusted deposit verification --> CONFIRMED
   |
   +-- 15 minutes --> EXPIRED

CONFIRMED --> CANCELLED | ATTENDED | NO_SHOW
```

Founder-approved launch rules:

- hold TTL = **15 minutes** from canonical hold creation;
- `holding_expires_at` is explicit canonical state, not a client timer;
- `HOLDING` consumes the booking's full `seat_count`;
- `EXPIRED` releases capacity;
- trusted deposit verification is required for normal confirmation;
- client-declared payment success is never authority;
- TOS launch prefill = **100,000 VND / seat**;
- deposit is editable per session before publish; 100k is a default, not a universal invariant;
- session price/deposit terms are snapshotted into the booking before payment begins;
- customer cancellation **>=24h before session** -> refund 100% deposit paid;
- customer cancellation **<24h** -> deposit non-refundable;
- no-show -> deposit non-refundable;
- PINO cancellation -> refund 100% deposit paid.

### Late-payment reconciliation

A trusted payment arriving after `EXPIRED` never silently confirms a booking.

Core must:

1. verify and dedupe payment evidence;
2. atomically try to reacquire the booking's full `seat_count`;
3. allow reacquisition only while the session remains eligible for confirmation and sufficient capacity exists;
4. if successful, confirm and retain late-payment provenance;
5. if unsuccessful, keep the booking non-confirmed and create a **refund-required reconciliation** outcome;
6. expose the reconciliation to staff without presenting the customer as confirmed.

Payment provider selection remains behind a provider-neutral adapter.

## Behavior

### Public discovery

- Weekend sessions appear near the top.
- Browse branch -> collection -> offering -> dated session.
- Acrylic offering = painting/theme; Piano offering = song.
- Public session presentation may include date/time, duration, price/deposit, bounded availability, mood and family-friendly state.

### Public booking

- No youth account, membership or enrollment required.
- Party supports adult(s) and family on eligible sessions.
- Contact + party data are collected before a hold.
- Afterwork Customer resolution occurs only inside the bounded Afterwork identity rules.
- Hold creation and multi-seat capacity validation are atomic.
- UX visibly distinguishes **Seat held** from **Booking confirmed**.
- Response returns public reference, `holding_expires_at`, commercial snapshot and next payment action.
- Expired holds stop consuming capacity.
- Late payment follows reacquire-or-refund reconciliation.

### Acrylic Afternoon

- `pick -> paint -> finish -> take home`.
- No progression requirement.
- Prototype launch catalog: Slow Living, Botanical Escape, Postcards, After Rain; four paintings each.
- Catalog availability is not the same as dated session availability.

### Piano Spa

- Single sessions are bookable.
- Optional Song Journey belongs to Afterwork Customer + Piano offering.
- Semantic stage vocabulary: `melody -> two_hands -> dynamics -> expression -> performance`.
- Session count is song/journey-specific, not globally fixed.
- Sleeve/obi/vinyl/recording/NFC fulfillment remains a bounded future lifecycle inside this feature or a child feature.

### TOS operations

- **This Weekend** — sessions, confirmed seats, active 15m holds, attention/reconciliation.
- **Sessions** — create/edit/publish/cancel shared session + Afterwork detail through protected Core commands.
- **Bookings** — public/manual bookings in one lifecycle.
- **Check-in** — only eligible confirmed bookings.
- **Piano Journeys** — progress + fulfillment.
- **Catalog** — collections/offerings under registered permissions.

Manual bookings use the same booking service and commercial lifecycle unless a future explicit override is approved.

## Domain rules

1. Core is canonical for durable Afterwork state.
2. Shared `sessions` owns generic scheduling/capacity ceiling.
3. Afterwork owns session detail/catalog/customer/booking/payment reconciliation/Journey semantics.
4. Every Afterwork session has canonical `center_id` in `afterwork_session_details`; this supplies Center scope and timezone context without forcing center-specific fields onto every generic session consumer.
5. New session creation requires an ACTIVE canonical Center; local input is interpreted using that Center's timezone before storing unambiguous timestamps.
6. Collection is curation, not entitlement.
7. Acrylic has no required Journey.
8. Afterwork adult identity is not Student/Parent identity.
9. Family participation does not create youth relationships.
10. Contact equality is not cross-domain identity authority.
11. Multi-seat hold + capacity validation + booking persistence is atomic.
12. Live Afterwork allocation never exceeds shared session capacity.
13. `HOLDING` consumes seats only until canonical expiry/cancellation/confirmation.
14. `EXPIRED` consumes no capacity.
15. `CONFIRMED` requires trusted deposit satisfaction in normal flow.
16. Late payment reacquires capacity atomically or enters refund-required reconciliation.
17. Commercial terms are snapshotted and immutable for historical obligation interpretation.
18. Public/manual flows converge on one booking lifecycle.
19. Published fields may be public; internal contact/payment/notes remain private.
20. Phone/email/slugs/provider refs/public booking refs are not authorization credentials.
21. Weekend presentation is not a Saturday/Sunday domain invariant.
22. Production public host is `afterwork.pinohouse.art`.

## Approved v1 persistence contract — implementation subject to handoff

### Shared `sessions`

Reuse existing generic fields for starts/ends, booking window, capacity, status, version and timestamps. A reviewed migration explicitly supports Afterwork delivery kind.

Do not add offering/customer/price/deposit/Journey fields to generic `sessions`.

### `afterwork_collections`

Fields conceptually include id, experience kind, name, slug, description, mood, public cover media ref, status `draft|published|archived`, sort order, timestamps/version.

### `afterwork_offerings`

Fields conceptually include id, collection id, experience kind, title, slug, description, mood, optional difficulty/default duration, family-friendly default, public cover media ref, status, timestamps/version.

### `afterwork_session_details`

One-to-one with shared session.

Required semantics include:

- `session_id` PK/FK;
- `center_id` FK to canonical Center;
- `offering_id`;
- `family_friendly`;
- `unit_price_amount_minor`;
- `unit_deposit_amount_minor`;
- `currency`;
- facilitator reference once staff linkage contract is available;
- bounded public/internal notes;
- timestamps/version where needed.

Launch default deposit is 100,000 VND/seat but remains editable before publish.

### `afterwork_customers` + contacts

Customer: id, display name, status, timestamps/version.

Contacts: id, customer id, kind `phone|email`, normalized/display value, primary flag, created/revoked timestamps.

Contacts support bounded lookup only. They do not authenticate or merge cross-domain identities.

### `afterwork_bookings`

Required semantics include:

- id, session id, customer id;
- adult/child/seat counts;
- status `holding|confirmed|expired|cancelled|attended|no_show`;
- `holding_expires_at`;
- unit price/deposit snapshots;
- total price and deposit-due snapshots;
- currency snapshot;
- unique public reference;
- source `public|staff`;
- created request id;
- lifecycle timestamps;
- version.

Hold expiry = creation + 15m under current launch policy. Expired/cancelled rows are retained.

### Payment/deposit persistence boundary

Provider-neutral records preserve booking obligation, amount/currency, provider reference, dedupe/event identity, verification state, refund/reconciliation state and provenance timestamps.

Provider-neutral states may include `pending`, `verified`, `refund_required`, `refund_pending`, `refunded`, `failed`; exact storage naming is a technical handoff detail.

Manual staff payment verification is **not enabled implicitly**. If later required, it needs an explicit permission + evidence/reason contract rather than pretending to be a provider callback.

## Core API/service contract — implementation subject to handoff

### Public reads

- `GET /afterwork/catalog`
- `GET /afterwork/sessions?from=&to=`
- `GET /afterwork/sessions/:sessionId`

Only published/public fields.

### Create hold

`POST /afterwork/bookings/holds`

Input: session id, party counts, name/contact, idempotency key.

Atomic Core behavior:

1. validate ACTIVE Center + published/open Afterwork session;
2. resolve/create bounded customer;
3. calculate seat count;
4. validate capacity;
5. snapshot price/deposit;
6. create `holding` booking with expiry +15m;
7. return public ref, expiry and provider-neutral payment next-action descriptor.

### Trusted payment verification

Adapter/system command:

- verify trust/signature;
- dedupe provider event;
- validate amount/currency/obligation;
- confirm eligible hold, or run late-payment reconciliation if expired;
- never overbook.

### Status read

`GET /afterwork/bookings/:publicReference/status`

Returns bounded booking/payment-next-step state only. Public reference possession alone does not expose contact/private data.

### Cancellation/refund

Core calculates refund eligibility from canonical session start + cancellation time:

- customer >=24h -> full deposit refund required;
- customer <24h -> no refund;
- no-show -> no refund;
- PINO/session cancellation -> full refund required.

Public self-cancellation requires a secure token/auth contract; public reference alone is insufficient. TOS cancellation requires Access Control.

### Provider-neutral payment adapter

Application/domain code depends on a port conceptually like:

```ts
interface DepositPaymentAdapter {
  createDepositRequest(input: DepositRequestInput): Promise<DepositRequestResult>;
  verifyProviderEvent(input: unknown): Promise<VerifiedDepositEvent>;
  requestRefund(input: RefundRequestInput): Promise<RefundRequestResult>;
}
```

Vendor SDK/types, webhook secrets, QR/payment URLs and provider-specific statuses remain in infrastructure adapters. Domain commands consume normalized evidence only.

## Access Control contract

The approved TOS Access Control doctrine requires stable `domain.resource.action` keys. Afterwork must register the following keys before protected runtime integration.

### CENTER-scoped operational permissions

- `afterwork.session.view`
- `afterwork.session.create`
- `afterwork.session.edit`
- `afterwork.session.publish`
- `afterwork.session.cancel`
- `afterwork.booking.view`
- `afterwork.booking.create`
- `afterwork.booking.cancel`
- `afterwork.attendance.submit`
- `afterwork.journey.view`
- `afterwork.journey.update`
- `afterwork.payment.reconcile`
- `afterwork.payment.refund`

Resource context derives `centerId` from `afterwork_session_details.center_id`; booking inherits the target session Center. Piano Journey v1 should carry canonical `center_id` so authorization remains explainable across sessions.

### GLOBAL catalog permissions

Because v1 Collection/Offering catalog is brand-level and has no Center ownership:

- `afterwork.catalog.view`
- `afterwork.catalog.edit`
- `afterwork.catalog.publish`
- `afterwork.catalog.archive`

Protected draft/catalog administration therefore requires GLOBAL scope in v1. Published public catalog reads require no staff permission.

### Contextual rules

- protected action target must resolve to canonical Center/resource context;
- CENTER grant must match the target Center exactly;
- `payment.refund` does not imply `payment.reconcile` or vice versa;
- booking view may expose bounded customer contact for operating that booking, but does not grant generic cross-domain customer access;
- public hold creation is an unauthenticated bounded command, not a staff permission bypass;
- Cloudflare Access authenticates TOS staff; Core authorizes the action.

### Explicit deny cases

- hidden TOS button called directly without permission;
- suspended/unmapped User;
- CENTER permission against another Center;
- catalog mutation with CENTER-only grant;
- HOLDING/EXPIRED booking passed to check-in;
- payment confirmation from client/browser claim;
- refund/reconciliation operation without its dedicated permission;
- public caller requesting private booking/contact fields.

Dependency: `tos-access-control` must reach the runtime state required by the feature registry before Afterwork protected integration proceeds.

## Audit + provenance contract

Every privileged mutation must be authorized and explainable. Normal domain history may satisfy audit where it records actor/request/provenance; corrections/high-risk actions require explicit privileged audit events.

Stable event taxonomy for v1:

- `AFTERWORK_SESSION_CREATED`
- `AFTERWORK_SESSION_UPDATED`
- `AFTERWORK_SESSION_PUBLISHED`
- `AFTERWORK_SESSION_CANCELLED`
- `AFTERWORK_BOOKING_MANUAL_HOLD_CREATED`
- `AFTERWORK_BOOKING_CANCELLED_BY_STAFF`
- `AFTERWORK_PAYMENT_VERIFIED`
- `AFTERWORK_LATE_PAYMENT_REACQUIRED`
- `AFTERWORK_PAYMENT_RECONCILIATION_REQUIRED`
- `AFTERWORK_REFUND_REQUESTED`
- `AFTERWORK_REFUND_COMPLETED`
- `AFTERWORK_ATTENDANCE_CORRECTED`
- `AFTERWORK_JOURNEY_CORRECTED`
- `AFTERWORK_CATALOG_PUBLISHED`
- `AFTERWORK_CATALOG_ARCHIVED`

Public hold creation/automatic expiry is normal domain history, not duplicated into privileged audit solely for volume. Payment records retain provider-event provenance regardless.

Audit stores actor/system provenance, target, relevant before/after, reason where required, timestamp and request/correlation id; never provider secrets/tokens.

## Stable errors + observability

Stable v1 domain error concepts:

- `AFTERWORK_SESSION_NOT_FOUND`
- `AFTERWORK_SESSION_NOT_BOOKABLE`
- `AFTERWORK_SESSION_FULL`
- `AFTERWORK_INVALID_PARTY`
- `AFTERWORK_CUSTOMER_CONTACT_INVALID`
- `AFTERWORK_HOLD_EXPIRED`
- `AFTERWORK_PAYMENT_NOT_VERIFIED`
- `AFTERWORK_PAYMENT_AMOUNT_MISMATCH`
- `AFTERWORK_LATE_PAYMENT_RECONCILIATION_REQUIRED`
- `AFTERWORK_BOOKING_NOT_CANCELLABLE`
- `AFTERWORK_BOOKING_CONFLICT`
- `AFTERWORK_DEPENDENCY_UNAVAILABLE`

Authorization failures use the canonical Access Control error boundary rather than Afterwork-specific pseudo-auth codes.

Logs/telemetry use request/correlation IDs and redact unnecessary phone/email/payment details. Public/TOS UX never reports confirmed success unless Core committed it.

## Media contract

Existing R2 Media foundation is suitable for **public Afterwork catalog/marketing artwork**:

- bytes remain in `pino-media`;
- metadata remains provider-neutral in `media_assets`;
- public delivery remains under `assets.pinohouse.art`;
- Afterwork should add a reviewed reserved object-key prefix such as `site/afterwork/<opaque-name>.<ext>` during implementation handoff rather than inventing keys in the app.

Piano customer performance recordings/NFC-linked media are **not automatically covered** by the current public-media contract. Their privacy/access semantics must be reviewed before treating those assets as public R2 delivery.

Media prerequisite status: public catalog artwork reuse is **CONFIRMED**; customer-performance privacy remains a bounded later decision.

## Platform Foundations review

### F1 — Domain authority + identity

**COMPLETE for v1.** Bounded customer, shared sessions, bounded booking/payment/Journey, thin app surfaces.

### F2 — Access / actor / trust

Permission vocabulary, scope, trust boundary and deny cases are defined. Runtime integration remains dependency-gated.

**COMPLETE at contract level; runtime dependency pending.**

### F3 — lifecycle + time

Hold TTL 15m, refund threshold 24h and late-payment behavior are Founder-approved. Center timezone comes from canonical Center context.

**COMPLETE for v1.**

### F4 — mutation safety

Atomic multi-seat allocation, idempotent holds/provider events, atomic late-payment reacquisition, no overbooking, immutable commercial snapshots and protected transaction boundaries are required.

**COMPLETE at contract level; implementation evidence pending.**

### F5 — audit

Event taxonomy and normal-domain-history boundary are defined above.

**COMPLETE at contract level.**

### F6 — policy/config ownership

#### INVARIANTS

- bounded adult identity;
- no silent cross-domain merge;
- Acrylic no Journey;
- shared session capacity canonical;
- Afterwork multi-seat booking bounded;
- HOLDING != CONFIRMED;
- trusted deposit verification;
- late payment never silently overbooks;
- historical commercial terms snapshotted;
- protected mutations server-authorized.

#### FOUNDER POLICY — APPROVED

- 15m hold;
- 100k VND/seat launch deposit prefill, editable per session before publish;
- >=24h customer cancel full deposit refund;
- <24h/no-show no deposit refund;
- PINO cancel full deposit refund;
- late payment reacquire-or-refund reconciliation.

#### OPERATIONAL DECISIONS

- active offerings;
- date/time/capacity/facilitator;
- actual price/deposit before publish;
- family-friendly flag;
- publish/cancel/manual booking/notes.

#### DEPLOYMENT CONFIG

- hostname/service binding;
- payment adapter endpoint/secrets;
- environment/D1/analytics.

**COMPLETE for current launch policy.**

### F7 — errors/operations

Stable errors and observability boundary are defined above.

**COMPLETE at contract level.**

## Prototype evidence and mandatory Founder review gate

Current prototype evidence:

- `vmtct/pino-afterwork` draft PR #1 — dedicated public root `/` prototype;
- `vmtct/pino-team-os` draft PR #31 — staff operational prototype;
- `pino-web` PR #18 — closed unmerged superseded evidence.

Prototype code remains mock-only: no Core/payment persistence or production deployment.

**Mandatory pre-implementation gate:** before any Afterwork implementation handoff may be marked `READY_FOR_IMPLEMENTATION`, the Founder must be given browser-accessible review deployments for both the public `pino-afterwork` prototype and the TOS Afterwork prototype, review both surfaces, and explicitly approve the prototype experience. CI success, screenshots, PR diffs, or spec approval alone do not satisfy this gate.

A Founder request to revise either prototype keeps readiness at `APPROVED_NOT_IMPLEMENTATION_READY` until the revised browser prototype is reviewed and approved.

## Acceptance criteria

Founder/product evidence should demonstrate:

- adult-first Acrylic + Piano positioning;
- weekend availability early;
- 4x4 Acrylic catalog;
- optional Piano Journey only;
- bounded Customer + shared Session boundary;
- 15-minute hold visibly distinct from confirmation;
- configurable deposit with 100k/seat launch prefill;
- 24h refund rule;
- late-payment reconciliation without overbooking;
- TOS visibility for hold/confirm/expiry/reconciliation;
- one future canonical Core state.

Before runtime implementation:

- both browser-accessible prototypes are reviewed and explicitly approved by Founder;
- Access Control dependency reaches required runtime state and permissions are registered;
- provider-neutral payment adapter contract is materialized in handoff/code interface without choosing vendor semantics in domain;
- public catalog Media prefix receives reviewed Media/ADR extension;
- customer performance-media privacy is either explicitly deferred or separately contracted;
- technical handoff is registered before `READY_FOR_IMPLEMENTATION`.

## Non-goals

- youth membership/Open Studio/Premium/trial entitlements;
- generic Person model as prerequisite;
- automatic Parent/Student creation from family guests;
- generic commerce/workflow engine;
- full CRM/marketing automation;
- forcing Acrylic into Piano progression;
- production deploy from prototype work;
- production route under `pinohouse.art/afterwork`.

## Technical readiness

Current state: **APPROVED_NOT_IMPLEMENTATION_READY**.

The v1 product and architecture contract is Founder-approved. F1-F7 are complete at the specification/contract level. This does **not** authorize implementation yet.

Remaining gates are execution/readiness prerequisites rather than unresolved product semantics:

1. deploy browser-accessible review prototypes for public Afterwork and TOS;
2. Founder reviews both and explicitly approves prototype UX;
3. `tos-access-control` reaches `LOCAL_INTEGRATED` and Afterwork permissions are registered;
4. canonical Center contract/runtime reaches the registry-required state;
5. create and register the implementation handoff only after prototype approval;
6. handoff must remain `NOT_READY` until all above gates are satisfied.

## Related

- `docs/platform-foundations.md`
- `docs/feature-governance.md`
- `docs/founder-delivery-entry-contract.md`
- `docs/features/approved/tos-access-control.md`
- `docs/features/approved/center-identity.md`
- `docs/adr/0008-r2-media-foundation.md`

## Registry note

`afterwork-experience` is Founder-approved but intentionally remains `APPROVED_NOT_IMPLEMENTATION_READY`. No migration/runtime implementation is authorized until browser prototype review, runtime prerequisites and registered handoff are complete.
