---
title: Membership, Access & Booking
spec_status: RECONSTRUCTED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Reconstructed from current code and accepted ADRs; founder review required
surfaces: pino-core, piner, pino-web, pino-team-os
related_adrs: 0007, 0012, 0015
code_modules: src/modules/membership, src/modules/access-policy, src/modules/booking, src/transport/http/routes/bookings.ts
---

# Membership, Access & Booking

## Intent

Centralize canonical membership eligibility and Session reservation rules in Core so public/member surfaces do not independently reinvent entitlement logic.

## Current implemented behavior

- Subscription is Student- and Path-specific.
- Enrollment can optionally assign a Student to a Running Class.
- Access Policy evaluates a Student + Session at Session start time.
- Initial admitted reasons are Trial Premium, Premium Home Path, Premium Explore, and Free Explore.
- Booking stores an immutable access-decision snapshot.
- Parent can create or cancel canonical Booking through authenticated Core routes.
- The current Booking service creates an eligible Parent Booking directly as `confirmed`.
- Current Booking creation atomically creates the access decision, weekly Explore claim when applicable, and a confirmed capacity allocation.
- Current Parent cancellation only accepts a `confirmed` Booking before Session start.
- The underlying migration already contains a `holding` Booking status and active capacity-hold state, but the current service bypasses them for Parent Booking creation.
- Current Booking rows retain `cancelled_at`, but current Booking storage does not materialize cancellation actor metadata on the Booking row; the audit event records the Parent actor for the existing Parent cancellation command.

## Current domain rules

- Free and Premium Explore currently share one database-authoritative weekly claim in the PINO timezone.
- The weekly claim is canonical access-policy state; it is not equivalent to a frontend-owned multi-pass balance.
- Trial Premium and Premium Home do not consume the Explore claim.
- Cancellation before Session start releases a claim; no-show retains it.
- Overlapping Subscriptions for different Paths are allowed; unlinked overlapping active Subscriptions for the same Student + Path are rejected.
- Current confirmed Booking, access snapshot, optional claim, capacity allocation, receipt, and audits commit atomically.

## Approved target reconciliation

ADR 0015 and the Approved `Piner Open Studio Request Flow` now resolve the earlier request-vs-Booking ambiguity for Open Studio.

Target behavior is:

`eligible -> canonical Booking(PENDING) -> Staff CONFIRM / REJECT -> attendance later`.

The Parent request is the Booking. There is no second durable Open Studio Request entity in front of it.

For Free Open Studio:

- a Student may have at most one active `PENDING` or `CONFIRMED` Booking at a time;
- that active-booking constraint is separate from the weekly Explore claim;
- pending Booking creation does not itself count as confirmed weekly participation;
- confirmation atomically confirms capacity and acquires the weekly Explore claim when applicable;
- cancelling/rejecting/expiring a pending Booking releases its active-booking/capacity state;
- cancelling a confirmed future Booking releases releasable capacity/weekly claim according to policy;
- cancellation never deletes the Booking;
- cancellation provenance must distinguish Parent from Staff and remain auditable/queryable.

The existing `holding` persistence token is a current-state predecessor that can support pending semantics during migration, but product/read contracts should expose one clear pending meaning.

## Explicit implementation drift

The current code does **not** yet satisfy the approved Open Studio target in these areas:

1. `BookingService.create()` writes `confirmed` immediately instead of pending/holding semantics.
2. It acquires the weekly Explore claim at Booking creation rather than Staff confirmation.
3. It writes a confirmed capacity hold immediately rather than a temporary active hold.
4. It has no Staff confirm/reject Booking commands in the reconstructed service.
5. It does not enforce the new one-active-Free-Open-Studio-Booking-per-Student invariant across Sessions.
6. Parent cancellation only handles confirmed Booking; pending cancellation is not implemented.
7. Staff cancellation provenance/read support is not implemented.
8. `REJECTED` is not present in the current Booking status check constraint.

These are known target gaps, not authority conflicts. Implementation should follow ADR 0015 rather than preserving the direct-confirm behavior merely because it is current code.

## Acceptance Criteria for future cutover

- Authenticated Parent can evaluate access for an authorized Student.
- Allowed Open Studio request creates canonical pending Booking rather than a second request entity.
- Core race-safely prevents more than one active Free Open Studio Booking per Student.
- Staff can confirm/reject pending Booking.
- Confirmation handles capacity and weekly Explore claim atomically.
- Parent/Staff cancellation preserves Booking history and actor provenance.
- Booking cancellation follows canonical claim/capacity release policy.
- Future Piner/member surfaces consume this Core contract rather than duplicating eligibility rules or inventing a separate pass ledger.

## Related

- `docs/features/approved/piner-member-space.md`
- `docs/features/approved/piner-open-studio-request-flow.md`
- `docs/features/approved/open-studio-guest-eligibility.md`
- `docs/features/current/open-studio.md`
- ADR 0007 — Membership, access policy, and canonical Booking.
- ADR 0012 — Open Studio guest eligibility privacy exception.
- ADR 0015 — Open Studio Booking lifecycle, Free active-booking guard, and cancellation provenance.
