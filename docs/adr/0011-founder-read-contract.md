# ADR 0011: Founder read contract completion

## Status

Accepted.

## Decision

The private `FounderControlPlane` Service Binding exposes canonical Path Program reads and richer Session and Public Registration projections. It remains unavailable through the public fetch handler.

Founder Session availability and the public Open Studio projection share the same D1 effective-capacity, active-allocation, and mapping definitions. Seat-consuming allocations are confirmed holds and active holds whose expiry is later than the evaluation instant. Released and expired holds do not consume capacity. Access offers are returned as an array because a Session may carry multiple canonical offers.

Public Registration `createdAt` is the canonical `submitted_at` value stored on `lead_public_registrations`.

## Booking windows

Session materialization continues to require explicit UTC ISO timestamps for `bookingOpensAt` and `bookingClosesAt`. Existing D1 constraints require opens before closes and closes no later than the resolved Session start.

The Founder UI may default opening to its current submission time and closing to one hour before Session start. Those values are valid only when submission occurs more than one hour before start. Core does not infer or silently adjust either timestamp.
