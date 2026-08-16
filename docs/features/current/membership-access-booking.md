---
title: Membership, Access & Booking
spec_status: RECONSTRUCTED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Reconstructed from current code and accepted ADRs; founder review required
surfaces: pino-core public API, future canonical member space
related_adrs: 0007, 0012
code_modules: src/modules/membership, src/modules/access-policy, src/modules/booking, src/transport/http/routes/bookings.ts
---

# Membership, Access & Booking

## Intent

Centralize canonical membership eligibility and Session reservation rules in Core so public/member surfaces do not independently reinvent entitlement logic.

## Behavior

- Subscription is Student- and Path-specific.
- Enrollment can optionally assign a Student to a Running Class.
- Access Policy evaluates a Student + Session at Session start time.
- Initial admitted reasons are Trial Premium, Premium Home Path, Premium Explore, and Free Explore.
- Booking stores an immutable access-decision snapshot.
- Parent can create or cancel canonical Booking through authenticated Core routes.

## Domain Rules

- Free and Premium Explore currently share one database-authoritative weekly claim in the PINO timezone.
- The weekly claim is canonical access-policy state; it is not equivalent to a frontend-owned multi-pass balance.
- Trial Premium and Premium Home do not consume the Explore claim.
- Cancellation before Session start releases a claim; no-show retains it.
- Overlapping Subscriptions for different Paths are allowed; unlinked overlapping active Subscriptions for the same Student + Path are rejected.
- Booking, access snapshot, optional claim, capacity allocation, receipt, and audits commit in one D1 batch.

## Current Gap and approved direction

The canonical Core capability exists and is tested, but the current public Member Space still uses a separate Notion-backed member/pass/booking flow. Cutover is not complete.

Approved Piner/guest behavior must consume Core eligibility rather than perpetuating the legacy pass model:

- authenticated Piner should render human-readable Explore eligibility from Core;
- the approved anonymous Open Studio guest flow should pre-check only the minimum weekly eligibility needed before accepting a request;
- if a confirmed Free Open Studio booking already consumes the current weekly allowance, the public flow should block another Free request before creation;
- the no-OTP disclosure for that guest pre-check is limited by ADR 0012.

Do not treat future Premium Explore benefits as a hard-coded quantity until a separate approved commercial/access policy defines them.

## Acceptance Criteria

- Authenticated Parent can evaluate access for an authorized Student.
- Allowed access can create a canonical Booking without exceeding capacity or weekly-claim rules.
- Booking cancellation follows the canonical claim-release policy.
- Future Piner/member surfaces consume this Core contract rather than duplicating eligibility rules or inventing a separate pass ledger.

## Related

- `docs/features/approved/piner-member-space.md`
- `docs/features/approved/open-studio-guest-eligibility.md`
- `docs/features/current/open-studio.md`
- ADR 0007 — Membership, access policy, and canonical Booking.
- ADR 0012 — Open Studio guest eligibility privacy exception.
