# ADR 0031: Parent authentication and session foundation

## Status

Accepted

## Context

ADR 0019 established OTP-based Parent authentication, PINO-owned member sessions, and relationship-based Student authorization. Later greenfield identity migrations established `parent_users`, `student_profiles`, and effective-dated `guardian_relationships`. Migration 0025 then made current Parent contact ownership unambiguous: one non-retired owner per `(identifier_type, normalized_value)`, while retired historical rows may coexist.

Older feature and ADR language still discussed simultaneous shared active contacts and a five-minute challenge. The Founder has resolved that governance lag for the F1C2A runtime foundation.

## Decision

- `parent_users` is the authenticated member principal. It is distinct from Staff `access_users` and carries no Staff RBAC permissions.
- Authentication resolves only the one current, non-retired `parent_contact_identifiers` row. Retired history never authenticates its former owner. A retired value may be assigned through a new row to the same or another Parent.
- A six-decimal-digit OTP proves control of exactly that current contact. It does not create, merge, transfer, or authorize Parent, Student, Guardian, or House Membership identity.
- An OTP challenge lasts ten minutes, permits at most five failed attempts, and is superseded by a newer challenge for the same current contact.
- Successful verification preserves the first `verified_at`, consumes the challenge once, and issues one opaque PINO Parent Session. Only a cryptographic token hash is persisted.
- Parent Sessions expire after ninety absolute days, do not slide or refresh, allow concurrent sessions, and retain immutable history after expiry or revocation.
- A Parent Session proves only Parent identity. Student authorization is re-evaluated from effective-dated Guardian relationships on every protected application request.
- Any effective Guardian relationship authorizes in V1; primary status and relationship type do not narrow authorization. One Parent may access many Students and one Student may be authorized to many Parents.
- Authentication never creates Parent, Student, Guardian, or House Membership records.

## Rationale

Single active contact ownership gives authentication one deterministic canonical Parent without heuristic identity selection. Keeping Session identity separate from Guardian authorization prevents long-lived sessions from freezing stale learner access. Hash-only secrets and durable terminal challenge/session history bound credential exposure and preserve security provenance.

## Consequences

- Provider-neutral OTP delivery remains an integration port. A production provider and its credentials are a release prerequisite, not canonical domain state.
- Parent/member HTTP token parsing and cookies remain a later transport slice.
- Contact retirement prevents future authentication through that identifier but does not transfer or automatically revoke already-established sessions.
- No generic principal, device, refresh-token, authentication-policy, or Staff-permission engine is introduced.

## Invariants

- At most one non-retired Parent contact owner exists per identifier type and normalized value.
- Raw OTPs and raw Parent Session tokens are never persisted or audited.
- One challenge can issue at most one Parent Session.
- Terminal challenges and revoked sessions never reopen and cannot be hard-deleted through ordinary operations.
- Parent and Student must both be active, and the Guardian interval must contain the request instant, for Student access.

## Supersedes / superseded by

This ADR supplements ADR 0019 and supersedes only its conflicting shared-active-contact and challenge-lifetime language. ADR 0019 remains historical authority for the unaffected Parent/member trust boundary.
