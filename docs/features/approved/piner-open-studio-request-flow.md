---
title: Piner Open Studio Request Flow
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-team-os
related_adrs: 0007, 0012
code_modules:
---

# Piner Open Studio Request Flow

## Intent

Define the learner/Parent-facing Open Studio flow inside Piner so Explore can move from discovery to an operationally confirmed physical visit without collapsing eligibility, request, confirmation, or attendance into one state.

Core remains the canonical authority for access/weekly eligibility. Piner renders that truth and the request lifecycle; Team OS/Staff owns the operational confirmation step.

## Product doctrine

`Eligibility != Request != Confirmation != Attendance`.

Piner must not make an eligible Open Studio session look confirmed merely because the family tapped a booking CTA.

The intended happy path is:

`Explore -> choose Open Studio -> Core eligibility pre-check -> submit request -> waiting for PINO -> Staff confirms -> confirmed touchpoint appears in Piner/Home`.

## Explore discovery

Explore may present upcoming Open Studio Sessions alongside internal campaigns and Premium discovery.

A Session card should communicate enough learner-facing context to choose it, such as:

- Path/activity family;
- activity title;
- date/time;
- age/eligibility context;
- request CTA when the current Student is eligible to proceed.

Piner does not own Session capacity or eligibility rules locally.

## Core eligibility pre-check

Before accepting a new Free Open Studio request, Piner must consume canonical Core eligibility.

For the current Free baseline:

- if the weekly Free allowance is available, the request may proceed;
- if a confirmed Open Studio already consumes the weekly allowance, a new Free request is blocked before submission;
- the blocked state should explain the weekly limit and offer a proportionate Premium-discovery CTA without inventing an unapproved Premium quantity or price.

Because Piner is an authenticated member surface, it may show the authorized Parent/Student the actual confirmed touchpoint details. This differs from the anonymous guest flow, where ADR 0012 limits unauthenticated disclosure to a coarse eligibility outcome.

## Requested state

Submitting an otherwise eligible Open Studio request enters an explicit `requested/pending confirmation` experience.

Learner-facing behavior:

- show that the request was sent;
- show the selected Open Studio context;
- explain that PINO still needs to confirm;
- keep the request distinct from a confirmed booking/touchpoint;
- allow Home/Explore to surface a lightweight continuity state while confirmation is pending.

The current operational direction is that Staff handles the request and confirmation/rejection through the existing operating workflow, including direct communication channels such as Zalo where appropriate.

The exact persistence/entity used for the pre-confirmation request is an architecture decision and must be reconciled with the current Core Booking model before production implementation.

## Confirmed state

When Staff confirms the request:

- Piner changes the learner-facing state to confirmed;
- the confirmed Open Studio becomes a physical touchpoint that can surface on Home;
- Explore reflects that the current weekly Free allowance is now consumed under the canonical Core rule;
- attempting another Free request in the same weekly window is blocked before submission;
- Piner may show the confirmed Session/activity/time because this is an authenticated authorized Student surface.

A confirmed state is not attendance. Attendance remains a separate downstream operational fact.

## Home continuity

A confirmed Open Studio should be eligible to surface on Home as a physical return-to-PINO touchpoint.

If it is within the approved imminent-session promotion window, the Home State Engine may promote it above optional digital continuation according to the existing Home priority policy.

A pending request may surface as a secondary lightweight status but should not outrank an actual confirmed physical touchpoint.

## Premium discovery

When a Free learner is blocked by the weekly confirmed-Open-Studio rule, the UX should avoid a dead-end rejection.

Use a truthful CTA such as:

`Khám phá quyền lợi Premium`.

Future pricing/plan comparison may support SaaS-like side-by-side plan comparison and in-place upgrade, but this spec does not define Premium Open Studio quantities, price, billing, or payment policy.

## Request concurrency implementation gate

The approved product behavior defines the weekly blocker around a **confirmed** Free Open Studio participation.

It does not yet define the canonical policy for multiple simultaneously pending Open Studio requests from the same Student in one weekly window.

The V9 prototype intentionally keeps one pending request in the local mock interaction so the happy path can be reviewed, but this must not be treated as a canonical business invariant.

Before production implementation, Founder/Core architecture must explicitly choose and document the pending-request concurrency rule, for example whether:

- only one pending request may exist at a time;
- multiple pending requests may exist until one is confirmed; or
- another reservation/hold policy applies.

Do not infer this rule from frontend convenience.

## Core Booking reconciliation gate

Current reconstructed Core documentation says an authenticated Parent can create a canonical Booking after an allowed access decision.

The approved Open Studio product flow requires a distinct Staff-confirmation step between request submission and confirmed participation.

Therefore production implementation must stop and reconcile the relationship between:

- Open Studio request;
- canonical Booking;
- Staff confirmation;
- capacity allocation / weekly claim timing.

Do not silently map `request` to `Booking` or `confirmed` to `Booking` without an explicit architecture decision, because that choice affects transaction timing, capacity, cancellation, claim consumption, audit history, and Staff workflow.

This is a pre-implementation authority/drift gate, not a reason to block visual/product prototyping.

## Acceptance Criteria

- Explore can open a selected Open Studio Session and show its learner-facing details.
- Piner checks Core eligibility before accepting a new Free request.
- An eligible Student can submit a request and see a pending-confirmation state.
- Requested is visibly different from confirmed.
- Staff confirmation can transition the learner-facing state to confirmed.
- A confirmed Open Studio can surface on Home as a physical touchpoint.
- Once the weekly Free allowance is consumed by a confirmed participation, another Free request is blocked before submission.
- The blocked state offers Premium discovery without hard-coding unapproved Premium quantities/pricing.
- Attendance remains distinct from confirmation.
- Piner does not become the source of truth for weekly eligibility or capacity.
- Production implementation stops until request-vs-Booking semantics and pending-request concurrency are explicitly reconciled.

## Prototype

V9 of the local Piner prototype validates the happy path:

`eligible -> requested -> Staff-confirmed -> Home continuity -> weekly block`.

The prototype uses mock state only and does not perform Core/TOS writes.

## Related

- `piner-member-space.md`
- `piner-home-state-engine.md`
- `open-studio-guest-eligibility.md`
- `../current/open-studio.md`
- `../current/membership-access-booking.md`
- ADR 0007 — Membership, access policy, and canonical Booking.
- ADR 0012 — Open Studio guest eligibility privacy exception.
