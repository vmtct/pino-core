# ADR 0019: PINO member authentication uses OTP and a PINO-owned member session

Status: accepted

Date: 2026-08-18

## Context

ADR 0005 introduced Parent authentication v1 using normalized Vietnamese phone + the date of birth of a related Student, followed by an opaque 30-day absolute session. That implementation remains current-state evidence, but Piner governance reconciliation exposed a better future member-authentication boundary.

The Founder has now approved the target member experience:

- phone identifies a candidate context but is not authorization;
- OTP proves current possession of the phone;
- child birth month/year is profile data, not an authentication secret;
- a PINO-owned member session is the durable authenticated boundary;
- trusted member sessions target 90 absolute days;
- shared-phone and unknown-phone cases fail closed into explicit recovery/onboarding rather than heuristic selection or automatic identity creation.

This ADR changes only the future member-authentication decision from ADR 0005. Identity promotion, explicit create/reuse resolution, guardianship independence, automatic Trial creation, and other ADR 0005 decisions remain in force unless separately superseded.

## Decision

1. Future PINO member authentication uses phone OTP as the approved authentication factor. Phone + Student DOB is no longer the target member-authentication factor.
2. Phone number is an external identifier/lookup value, not canonical Parent identity and not authorization.
3. OTP/provider challenge IDs and provider subjects are replaceable integration data. They do not become canonical Parent identity.
4. After OTP verification, Core must safely resolve exactly one canonical Parent/member principal before private member state is exposed or a PINO member session is issued.
5. Shared phone values remain valid. If a verified phone maps ambiguously to multiple Parent candidates, the flow stops in an explicit recovery/resolution state. Name, DOB, birth month/year, or other personal data must not be used to silently guess the Parent.
6. A verified phone with no approved canonical Parent mapping enters an explicit recovery/onboarding state. It must not auto-create, auto-merge, or auto-link Parent/Student records.
7. Core issues and owns the member session. Session secrets are not stored in plaintext, sessions are revocable, and the approved trusted-session product target is 90 absolute days.
8. A valid member session does not freeze authorization. Every protected member operation derives the Parent principal from the session and validates current Parent→Student relationships and owning-domain access rules server-side.
9. The active Student is presentation/session context only. A cached Student choice is valid only while that Student remains authorized for the current Parent.
10. Child birth month/year is profile-completion data, not a password, security question, or recurring authentication factor.
11. First activation may collect birth month/year before OTP for a smoother setup flow, but that value is staged only. It may be committed canonically only after successful OTP verification, canonical Parent resolution, and authorization of the target Student.
12. Existing canonical birth data is never silently overwritten from pre-auth input. A mismatch becomes a post-auth profile/data-quality resolution.
13. The narrowly governed anonymous Open Studio coarse-eligibility exception, where applicable, remains separate and does not authenticate a member or authorize private Student data.

## Rationale

This separates three concerns that the earlier phone+DOB flow coupled together:

- phone possession proves authentication;
- canonical Parent→Student relationships prove member ownership/authorization;
- child birth data improves the Student profile.

The separation reduces reliance on child personal data as a secret, supports a low-friction returning-member experience, preserves shared-phone reality, and avoids making an external OTP provider the source of PINO identity.

A 90-day trusted session reduces repeated OTP friction for Parent-held devices while retaining revocation and current server-side relationship checks.

## Consequences

Positive:

- returning members with a valid session can restore the last still-authorized Student without repeated OTP or birth prompts;
- OTP provider can be replaced without changing PINO Parent/Student identity;
- birth profile precision can evolve independently from authentication;
- ambiguous or unknown identity is fail-closed rather than silently merged;
- downstream Piner features receive one canonical member-session/Student-ownership boundary.

Trade-offs:

- current phone+DOB authentication requires an explicit migration/cutover plan;
- OTP introduces an external availability/abuse/rate-limit dependency;
- shared-phone ambiguity requires a real recovery workflow rather than a heuristic shortcut;
- existing full-DOB data and the approved month/year family-facing baseline require technical data-model reconciliation before implementation.

## Invariants

- authentication is not authorization;
- phone, DOB, birth month/year, provider IDs, and client-supplied Student IDs are not canonical identity/ownership proof;
- no private Student/member data is exposed before canonical Parent resolution, except separately approved bounded public exceptions;
- shared-phone ambiguity fails closed;
- unknown verified identities do not auto-create/merge canonical records;
- session secrets are never stored in plaintext;
- session validity never freezes stale guardianship, entitlement, or resource ownership;
- pre-auth profile input cannot mutate canonical Student data.

## Migration / rollout

The approved target does not mean current runtime has already changed.

Implementation must be performed from current canonical `main` under the governed `member-authentication` feature and a future `READY_FOR_CODEX` handoff. Technical readiness must define:

- OTP provider abstraction and protected challenge contract;
- exact session persistence/rotation/revocation mechanics;
- retry, idempotency, concurrency, and abuse protection;
- birth-profile precision/provenance representation;
- compatibility and cutover from current phone+DOB sessions;
- failure/recovery behavior for ambiguous and unknown verified phones;
- automated security and ownership tests.

Do not preserve phone+DOB as a hidden alternate privileged member-auth path after the approved cutover merely for convenience.

## Supersedes / superseded by

Supersedes the **Parent authentication factor and 30-day member-session target** in ADR 0005 for future member authentication.

ADR 0005 remains authoritative historical context and remains active for its other identity-promotion, guardianship, Trial, transaction, and audit decisions unless separately superseded.

## Related

- `0005-identity-foundation.md`
- `../features/approved/member-authentication.md`
- `../features/current/identity-trial.md`
- `../platform-foundations.md`
