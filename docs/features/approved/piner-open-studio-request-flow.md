---
title: Piner Open Studio Request Flow
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-team-os
related_adrs: 0007, 0012, 0015
code_modules:
---

# Piner Open Studio Request Flow

## Intent

Define the learner/Parent-facing Open Studio flow inside Piner so Explore can move from discovery to an operationally confirmed physical visit without collapsing eligibility, Booking state, confirmation, cancellation, or attendance into one concept.

Core remains the canonical authority for access/weekly eligibility and Booking lifecycle. Piner renders and manages the authorized Student's Booking interaction; Team OS/Staff owns the operational confirm/reject/cancel actions.

## Product doctrine

`Eligibility != Booking(PENDING) != Booking(CONFIRMED) != Attendance`.

The Parent request itself creates the canonical Booking. There is no separate durable Open Studio Request entity before Booking for this flow.

Happy path:

`Explore -> choose Open Studio -> Core eligibility pre-check -> create Booking(PENDING) -> waiting for PINO -> Staff confirms -> Booking(CONFIRMED) -> confirmed touchpoint appears in Piner/Home -> attendance later`.

Cancellation/rejection are durable Booking status transitions, not deletion.

## Explore discovery

Explore may present upcoming Open Studio Sessions alongside internal campaigns and Premium discovery.

A Session card should communicate enough learner-facing context to choose it, such as:

- Path/activity family;
- activity title;
- date/time;
- age/eligibility context;
- request CTA when the current Student may proceed.

Piner does not own Session capacity or eligibility rules locally.

## Core eligibility pre-check

Before accepting a new Free Open Studio Booking, Piner must consume canonical Core eligibility.

For the current Free baseline, creation is blocked if either of these canonical constraints says no:

1. a confirmed/retained weekly Explore claim already makes the Student ineligible for that weekly window; or
2. the Student already has another active Free Open Studio Booking.

Because Piner is an authenticated member surface, it may show the authorized Parent/Student the actual active Booking details. This differs from the anonymous guest flow, where ADR 0012 limits unauthenticated disclosure to a coarse eligibility outcome.

## One active Free Booking at a time

A Free Student may hold at most one active Open Studio Booking at a time.

For this product rule, active means `PENDING` or `CONFIRMED` until the Booking reaches a terminal lifecycle state.

Therefore:

- a Student with a pending Free Booking cannot create another Free Booking for a different Session;
- a Student with a confirmed Free Booking cannot create another Free Booking;
- once a pending Booking is rejected/cancelled/expired, the active-booking blocker is released;
- once a confirmed Booking is cancelled before Session start under the approved policy, the active-booking blocker and releasable weekly claim are released;
- after attendance/no-show, the active Booking is no longer pending/confirmed, but the weekly Explore claim may still block another Booking in the same week according to the existing policy.

Piner must not implement this as local UI state. Core must enforce it race-safely.

## Pending Booking creation

When the Parent taps the final Open Studio request action after eligibility succeeds:

- Core creates a canonical Booking immediately;
- learner-facing status is `PENDING`;
- the Booking remains durable even if later rejected or cancelled;
- access-decision evidence is recorded canonically;
- a temporary capacity hold may be created according to ADR 0015/current capacity infrastructure;
- the weekly confirmed Explore allowance is not yet treated as consumed solely because the Booking is pending.

Piner should show:

- selected Session/activity;
- `Đang chờ PINO xác nhận` or equivalent;
- a clear distinction from a confirmed visit;
- an option for the Parent to cancel while cancellation is still allowed.

A pending Booking may surface on Home/Explore as a lightweight continuity state, but it must not outrank an actual confirmed physical touchpoint.

## Staff confirmation

Staff resolves pending Bookings through Team OS/authorized operations.

On confirmation:

- Booking becomes `CONFIRMED`;
- capacity confirmation/reacquisition occurs atomically;
- the weekly Explore claim is acquired when applicable;
- Piner changes the learner-facing state to confirmed;
- the confirmed Open Studio becomes a physical touchpoint that can surface on Home;
- Explore reflects that the current Free allowance/active Booking is in use.

A confirmed state is not attendance. Attendance remains downstream operational truth.

## Staff rejection

If PINO cannot accept a pending Booking, Staff may reject it.

`PENDING -> REJECTED` is a terminal historical transition for that Booking.

Rejection:

- does not delete the Booking;
- releases the active Free Booking blocker;
- releases any temporary capacity hold;
- does not consume a confirmed weekly Explore allowance;
- may surface a concise Parent-facing outcome such as `PINO chưa thể xác nhận buổi này`.

A rejection is semantically different from cancellation: rejection means PINO did not accept the pending request; cancellation means an existing Booking was actively cancelled by Parent/Staff/system.

## Parent cancellation

The Parent may change plans and cancel an authorized Student's pending or confirmed future Booking while cancellation remains allowed by Session policy.

Piner should provide a clear but non-destructive `Huỷ booking` action from the active Booking context.

Recommended interaction:

`View active Booking -> Huỷ booking -> confirmation prompt -> Booking(CANCELLED)`.

Cancellation must never delete the Booking.

After cancellation, Piner should be able to show a lightweight historical state such as:

- `Bạn đã huỷ booking này` when Parent cancelled; or
- `PINO đã huỷ booking này` when Staff cancelled.

For pending cancellation:

- release the active Free Booking blocker;
- release any temporary capacity hold;
- no confirmed weekly claim should remain solely from the pending Booking.

For confirmed cancellation before Session start:

- release capacity according to canonical capacity policy;
- release the weekly Explore claim according to ADR 0007/0015;
- release the active Free Booking blocker.

After release, the family may choose another Open Studio if all other Core eligibility rules allow it.

## Staff cancellation and provenance

Authorized Staff may cancel operationally from Team OS.

Core must preserve who cancelled. Cancellation provenance is canonical, not inferred from UI copy.

At minimum the lifecycle must retain:

- cancellation timestamp;
- actor type (`parent`, `staff`, or system where relevant);
- actor ID where applicable;
- optional cancellation reason/reference;
- immutable audit event.

Booking history is append/transition oriented. Cancelled/rejected Bookings remain queryable and are never removed merely to make the active list cleaner.

## Home continuity

A `CONFIRMED` Open Studio is eligible to surface on Home as a physical return-to-PINO touchpoint.

If it is within the approved imminent-session promotion window, the Home State Engine may promote it above optional digital continuation according to existing priority policy.

A `PENDING` Booking may surface as a secondary status such as `Đang chờ PINO xác nhận`.

A terminal `CANCELLED`/`REJECTED` state may be shown briefly for clarity/history but should not continue to occupy the primary Home action after the user has understood it.

## Blocking a second Free Booking

If a Free Student already has a `PENDING` Booking and selects another Session:

- do not create another Booking;
- explain that one Open Studio Booking is already waiting for confirmation;
- direct the Parent to view/cancel the existing Booking if they want to change Session.

If a Free Student already has a `CONFIRMED` Booking/weekly allowance consumed:

- do not create another Free Booking;
- show the confirmed Booking context in authenticated Piner;
- offer a proportionate Premium-discovery CTA without inventing an unapproved Premium quantity or price;
- still allow the Parent to manage/cancel the existing Booking when policy permits.

## Premium discovery

When a Free learner is blocked by the confirmed weekly rule, the UX should avoid a dead-end rejection.

Use truthful copy such as:

`Khám phá quyền lợi Premium`.

Future pricing/plan comparison may support SaaS-like side-by-side plan comparison and in-place upgrade, but this spec does not define Premium Open Studio quantities, price, billing, or payment policy.

A `PENDING` blocker is primarily a booking-management problem, not automatically a Premium upsell moment. The first CTA should help the Parent manage/cancel the existing pending Booking.

## Canonical lifecycle summary

Product semantics:

- `PENDING` — Booking exists; awaiting Staff resolution.
- `CONFIRMED` — PINO accepted the Booking; physical touchpoint exists.
- `REJECTED` — Staff did not accept the pending Booking; historical record retained.
- `CANCELLED` — Parent/Staff/system cancelled; actor provenance retained.
- `EXPIRED` — pending Booking/hold ended under operational expiry policy.
- `ATTENDED` / `NO_SHOW` — downstream Session outcome states/facts.

The current persistence schema already contains `holding` as a predecessor storage token for pending semantics. ADR 0015 governs reconciliation; Piner should not expose confusing storage terminology.

## Acceptance Criteria

- Explore can open a selected Open Studio Session and show learner-facing details.
- Piner checks Core eligibility before accepting a new Free Booking.
- An eligible Parent request creates a canonical Booking in `PENDING` semantics.
- `PENDING` is visibly different from `CONFIRMED`.
- A Free Student cannot hold more than one active `PENDING`/`CONFIRMED` Open Studio Booking at a time.
- Staff can confirm a pending Booking.
- Staff can reject a pending Booking without deleting it.
- A confirmed Open Studio can surface on Home as a physical touchpoint.
- Parent can cancel a cancellable pending/confirmed Booking from Piner.
- Staff can cancel operationally from TOS.
- Cancellation records whether Parent or Staff performed it.
- Cancelled/rejected Booking history is retained.
- Releasing a pending/confirmed Booking makes another request possible only if all remaining Core eligibility rules allow it.
- Once a confirmed Free participation/claim still consumes the weekly allowance, another Free Booking is blocked before creation.
- Attendance remains distinct from Booking confirmation/cancellation.
- Piner does not become the source of truth for eligibility, active-booking uniqueness, capacity, or weekly claims.

## Prototype

V10 of the local Piner prototype now validates the resolved lifecycle with mock state:

- eligible -> create canonical-style `Booking(PENDING)`;
- pending Booking blocks a second Free Booking and points the Parent toward managing/cancelling the existing Booking rather than upselling immediately;
- Parent can cancel pending or confirmed Booking;
- Staff can confirm, reject, or cancel in prototype controls;
- cancelled state records whether Parent or Staff cancelled and keeps a durable Booking ID/history state;
- confirmed state acquires the simulated weekly claim;
- after cancellation/rejection, the active-booking blocker is released so another request can be attempted if other eligibility rules allow it.

V10 remains a local product prototype only and performs no Core/TOS writes. Runtime Core still has the implementation drift documented in `current/membership-access-booking.md` and must be migrated under ADR 0015 before production use.

## Related

- `piner-member-space.md`
- `piner-home-state-engine.md`
- `open-studio-guest-eligibility.md`
- `../current/open-studio.md`
- `../current/membership-access-booking.md`
- ADR 0007 — Membership, access policy, and canonical Booking.
- ADR 0012 — Open Studio guest eligibility privacy exception.
- ADR 0015 — Open Studio Booking lifecycle, Free active-booking guard, and cancellation provenance.
