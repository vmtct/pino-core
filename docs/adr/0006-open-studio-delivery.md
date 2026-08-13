# ADR 0006: Open Studio delivery and capacity

Status: accepted

## Decision

Running Classes express constrained RFC 5545 scheduling intent. Explicit Sessions are runtime truth and own capacity. Public Registration remains pre-canonical intake and receives a one-seat Capacity Hold atomically at submission. Availability is always derived; no editable available-seat value exists.

D1 triggers are the authoritative admission mechanism. An initial hold and an expired-hold confirmation calculate effective allocations inside the write transaction and abort with `SESSION_FULL` when capacity would be exceeded. Active holds count only before effective expiry; confirmed allocations count until an explicit terminal action. Capacity cannot be reduced below effective allocations.

Public registration submission requires a hashed idempotency key. Internal lifecycle and attendance commands use transactional command receipts. Attendance, explicit identity resolution, Identity Promotion, guardian resolution, and first eligible Trial activation are composed into one D1 batch. No-show creates no identity or Trial. A trusted existing-Student path requires an opaque Parent session and an active guardian relationship.

Only bounded public Session reads and Public Registration submission are exposed. Staff mutations remain internal pending an authenticated service boundary.

## Consequences

D1 binding batches are predetermined transactions, so correctness-sensitive branches use constraints, triggers, conditional inserts, and uniqueness rather than JavaScript read/check/write sequences. Session, Registration, Hold, Attendance, identity, Trial, command receipt, and audit mutations roll back together on any failure.
