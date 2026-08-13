# ADR 0005: Identity foundation boundaries

Status: accepted

## Context

Public Open Studio registration data precedes canonical identity. Canonical Parent and Student identities are established only when eligible on-premise attendance is confirmed. A Student can have multiple independently revocable guardians. Parent authentication v1 verifies a normalized Vietnamese phone plus the date of birth of a related Student, then replaces those credentials with an opaque session.

## Decision

- Store public registrations separately from canonical identity; one registration describes one child.
- Promote through one atomic D1 batch. A transaction-only claim UUID serializes promotion while the business status moves directly from `submitted` to `promoted`.
- Require explicit `create` or `reuse` resolution for Parent and Student. Never infer identity by matching personal data.
- Represent guardianship as its own revocable relationship.
- Allow shared phone values. Authentication succeeds only when the phone/DOB pair resolves to exactly one active Parent through an active guardian relationship.
- Issue 256-bit random bearer tokens once, persist SHA-256 hashes only, expire after 30 absolute non-sliding days, and support revocation.
- Keep attendance behind `AttendanceEvidencePort`. No Attendance, Session, or Booking table is part of this phase.
- Store one immutable automatic Student Trial per Student. Its start is the PINO-local attendance date in `Asia/Ho_Chi_Minh`; its exclusive end is 14 calendar days later.
- Commit every canonical mutation and its successful audit event in the same D1 batch.

## API surface

Only `POST`, `GET`, and `DELETE /v1/parent-auth/session` are exposed. Promotion, guardian management, intake submission, and trial activation remain application services for future trusted adapters. Health routes are unchanged.

## Consequences

Phone/DOB credentials do not become request credentials after sign-in. Promotion and trial activation cannot be called from public HTTP routes. Authentication throttling remains required before a production authentication release; it is intentionally outside this development-only synthetic-data phase.
