---
title: Parent / Student Identity & Trial
spec_status: RECONSTRUCTED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Reconstructed from current code and accepted ADRs; founder review required
surfaces: pino-core public auth, future parent surfaces
related_adrs: 0005, 0006, 0014
code_modules: src/modules/identity, src/modules/intake, src/transport/http/routes/parent-auth.ts
---

# Parent / Student Identity & Trial

## Intent

Create canonical Parent and Student identities only from trusted attendance outcomes, then provide the currently implemented bounded Parent authentication mechanism for existing canonical families.

## Current reconstructed behavior

- Public registration data remains pre-canonical until explicit promotion.
- Promotion requires explicit create/reuse resolution; identity is never inferred from similar personal data.
- Guardianship is an independently revocable relationship.
- Current parent-auth v1 verifies normalized Vietnamese phone + related Student date of birth, then issues an opaque bearer session.
- First eligible attendance creates one immutable automatic Student Trial beginning on the PINO-local attendance date and ending 14 calendar days later.

## Domain Rules

- Shared phone values are allowed.
- In the current legacy auth implementation, authentication succeeds only when phone + DOB resolves to exactly one active Parent through an active guardian relationship.
- Current implementation persists only SHA-256 hashes of bearer tokens; legacy sessions expire after 30 absolute non-sliding days and can be revoked.
- No-show creates no identity or Trial.
- Attendance evidence, identity promotion, guardian resolution, Trial activation, command receipt, and audit mutations are transactionally composed where required.

## Approved target divergence

The phone+DOB/30-day authentication behavior above is **current reconstructed implementation**, not the approved Piner target.

`docs/features/approved/piner-authentication.md` and ADR 0014 supersede the authentication ceremony/session-policy portion for future Piner/member implementation:

- phone remains an identifier rather than a credential;
- OTP proves phone possession;
- birth month/year is activation/profile data rather than an authentication factor;
- successful authentication exchanges into a PINO-owned member session;
- the initial trusted-session product target is approximately 90 days, subject to security review and revocation policy.

Do not copy the current phone+DOB mechanism into Piner merely because this reconstructed feature is partially implemented.

Canonical identity promotion, guardianship, Trial, and unaffected ADR 0005 decisions remain valid unless separately superseded.

## UX Implications

Current Core auth capability exists, but canonical Piner Parent/Student account surfaces and the approved OTP member-auth target are not yet implemented.

Any implementation plan for Piner must use the approved Authentication spec/ADR rather than treating current parent-auth v1 as future authority.

## Acceptance Criteria

Current reconstructed behavior:

- Eligible attendance can promote canonical identity without heuristic matching.
- Current parent-auth v1 can create, validate, and revoke an opaque session.
- One Student receives at most one automatic Trial.

Approved Piner authentication acceptance criteria live in `docs/features/approved/piner-authentication.md`.

## Related

- `docs/features/approved/piner-authentication.md`
- ADR 0005 — Identity foundation boundaries.
- ADR 0014 — Piner member authentication boundary.
