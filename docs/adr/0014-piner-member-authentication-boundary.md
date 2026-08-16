# ADR 0014: Piner member authentication boundary

## Status

Accepted.

## Context

ADR 0005 introduced a development-phase Parent authentication mechanism using normalized Vietnamese phone plus a related Student date of birth, then issuing an opaque 30-day bearer session. That mechanism was appropriate for the identity foundation phase but is not the Founder-approved target for Piner member authentication.

The approved Piner Authentication feature requires a clearer trust boundary:

- phone number identifies a possible account context but is not a credential;
- OTP proves control of the phone number;
- child birth month/year is activation/profile-confirmation data, not an authentication factor;
- successful authentication exchanges into a PINO-owned member session;
- returning trusted devices should avoid repeated OTP while the member session remains valid.

Open Studio guest eligibility has a separate, narrowly approved unauthenticated privacy exception under ADR 0012. That exception must not be generalized into member authentication.

## Decision

- Piner member authentication uses phone + OTP as the authentication ceremony.
- Birth month/year is not a credential and must not be used as a password, secret question, or fallback authentication factor.
- Provider-specific OTP identity/tokens are integration state only. Canonical Parent identity and authorization remain PINO-owned.
- After successful OTP verification and canonical Parent resolution, Core issues a PINO-owned member session used for authenticated member operations.
- The initial product-policy target for a trusted member session is approximately 90 days, subject to implementation-time security review, explicit revocation, and future versioned policy changes.
- Member authorization derives accessible Students from canonical active Parent↔Student/guardian relationships. Possession of Student IDs or other record IDs never grants access.
- Phone values may be shared by more than one canonical Parent. OTP proves possession of the phone but does not justify heuristic selection between multiple matching Parent records. Ambiguous canonical Parent resolution must be handled explicitly after OTP without exposing unrelated member data.
- Existing phone+DOB/30-day behavior from ADR 0005 remains historical/current implementation context only until migrated; it is not the target Piner authentication contract.

## Open Studio guest exception

ADR 0012 remains an intentional exception for the anonymous Open Studio guest pre-check. That flow may use an entered phone number without OTP to reveal only the coarse weekly eligibility outcome needed to prevent an invalid second Free Open Studio request.

It may not establish a member session, expose Student/account details, or authorize member actions.

## Rationale

OTP provides a real proof-of-possession factor while preserving a low-friction Parent experience. Keeping Birth Profile data separate from authentication prevents personal-data knowledge from becoming an account credential and allows PINO to collect only the birth precision the product actually needs.

A PINO-owned session also prevents Piner from becoming coupled to one OTP vendor and allows future migration to another SMS/provider without changing canonical identity or downstream authorization semantics.

## Consequences

- Core requires a provider-neutral OTP boundary and a Piner member-session contract.
- Existing parent-auth routes based on phone + DOB must not be copied into Piner as the target model.
- Migration/cutover must preserve canonical Parent/Student/guardian identities while changing the authentication ceremony and session policy.
- Session lifetime, resend/attempt thresholds, and provider choice remain configurable security/implementation policy unless explicitly fixed by a later approved decision.
- Shared-phone ambiguity must be treated as an account-resolution state, not solved by personal-data guessing.

## Invariants

- Phone alone never authenticates a Parent.
- Birth information never authenticates a Parent.
- OTP/provider identity never replaces canonical PINO Parent identity.
- Every member resource/action is authorized against the PINO member session and canonical Parent↔Student relationships.
- The ADR 0012 guest exception does not weaken authenticated member boundaries.

## Migration / rollout

Implementation should introduce the new OTP/session contract behind Core while preserving the existing identity model. Legacy phone+DOB authentication may remain temporarily available only where explicitly needed during cutover and should be retired from member-facing use once Piner adopts the new contract.

## Supersedes / superseded by

This ADR supersedes only the Parent authentication ceremony and 30-day session-policy portions of ADR 0005 for the Piner/member target architecture. ADR 0005 remains accepted history for canonical identity promotion, explicit create/reuse resolution, guardianship, Trial semantics, and other unaffected decisions.

ADR 0012 remains the separate Open Studio guest eligibility privacy exception.
