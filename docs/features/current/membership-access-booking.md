---
title: Legacy Snapshot — Membership Access & Booking
feature_kind: LEGACY_SNAPSHOT
spec_status: SUPERSEDED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Reconstructed from current code and accepted ADRs; founder review required
surfaces: pino-core public API, future canonical member space
related_adrs: 0007
code_modules: src/modules/membership, src/modules/access-policy, src/modules/booking, src/transport/http/routes/bookings.ts
---

# Membership, Access & Booking

> Historical current-state evidence only. Optional Enrollment, weekly Explore claims, premium-home access, regular Premium Booking, and dated-end entitlement semantics are superseded by the greenfield commercial, delivery, participation, and Open Studio specs under ADR 0029. The recorded `PARTIAL` implementation status is intentionally unchanged.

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

- Free and Premium Explore share one database-authoritative weekly claim in the PINO timezone.
- Trial Premium and Premium Home do not consume the Explore claim.
- Cancellation before Session start releases a claim; no-show retains it.
- Overlapping subscriptions for different Paths are allowed; unlinked overlapping active subscriptions for the same Student + Path are rejected.
- Booking, access snapshot, optional claim, capacity allocation, receipt, and audits commit in one D1 batch.

## Current Gap

The canonical Core capability exists and is tested, but the current public Member Space still uses a separate Notion-backed member/pass/booking flow. Cutover is not complete.

## Acceptance Criteria

- Authenticated parent can evaluate access for a guarded Student.
- Allowed access can create a canonical Booking without exceeding capacity or weekly-claim rules.
- Booking cancellation follows the canonical claim-release policy.
- Future Member Space should consume this Core contract rather than duplicate eligibility rules.
