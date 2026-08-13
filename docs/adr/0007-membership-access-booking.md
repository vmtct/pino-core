# ADR 0007: Membership, access policy, and canonical Booking

Status: accepted

## Decision

PINO models a Subscription as a Student- and Path-specific commercial agreement. Enrollment is an optional assignment to a Running Class; Session is authoritative occurrence truth; Booking is a canonical Student reservation for one Session. Public Registration remains pre-canonical intake and is not collapsed into Booking.

Eligibility is centralized in `pino-core` and evaluated at `Session.starts_at`. Every admitted Booking stores an immutable decision under policy version `pino-access-2026-08-v1`. Initial reasons are Trial Premium, Premium Home Path, Premium Explore, and Free Explore. Session access offers explicitly declare which routes are available.

Explore weeks are Monday 00:00 inclusive through the next Monday exclusive in `Asia/Ho_Chi_Minh`. Free and Premium Explore share one database-authoritative weekly claim. Trial Premium and Premium Home do not consume it. Cancellation before Session start releases a claim; No-show retains it.

Subscriptions for different Paths may overlap. Unlinked overlapping active Subscriptions for the same Student and Path are rejected. A linked successor may overlap but access evaluation selects one Subscription, so renewal overlap never adds entitlement. Pause is a Founder-approved PINO-local date interval.

## Concurrency

Booking writes use one D1 `batch()`: Booking, access snapshot, optional weekly claim, confirmed capacity allocation, command receipt, and audits. The partial unique weekly-claim index gives exactly one winner across concurrent Sessions. The generalized capacity trigger remains authoritative for Registration and Booking final-seat races. Failed statements roll back the complete batch.

No interactive transaction callback, Durable Object, queue, KV, R2, or additional database is introduced.
