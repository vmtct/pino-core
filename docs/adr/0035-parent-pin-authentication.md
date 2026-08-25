# ADR 0035: Parent authentication uses a staff-bootstrapped PIN

## Status

Accepted

## Context

ADRs 0019, 0031, and 0034 established PHONE OTP as the Parent authentication factor. Provider integration proved operationally separate from canonical Parent identity, but it also made Parent login depend on Zalo or SpeedSMS availability. The Founder has replaced that runtime factor with a PINO-owned six-digit PIN while retaining the existing Parent principal, opaque ninety-day session, and current Guardian authorization boundaries.

## Decision

- Canonical Parent login is `PHONE + six-digit PIN`. EMAIL remains unsupported and is rejected before lookup.
- Authorized staff bootstrap or reset a cryptographically random one-time temporary PIN. It expires after 72 hours and can establish only a 15-minute `PIN_CHANGE_REQUIRED` authorization.
- The Parent must replace the temporary PIN before receiving a full Parent session. Persistent PINs have no ordinary expiry.
- PIN material is parent-bound and peppered before storage derivation: `HMAC-SHA-256(PARENT_PIN_PEPPER, parentUserId + ":" + pin)`, followed by PBKDF2-HMAC-SHA-256 with a random per-credential salt and 100,000 iterations.
- Exactly five consecutive failures lock the credential for 15 minutes. Success, reset, or replacement clears the failure state.
- Unknown phone, inactive Parent, retired contact, missing/revoked/expired credential, wrong PIN, and locked credential share one public invalid-credential result.
- `identity.parent_pin.manage` at GLOBAL scope authorizes the private BO issue/reset commands. Parent RBAC remains separate from Staff Access Control.
- Reset replaces the credential atomically and revokes all active Parent sessions and restricted change sessions.
- Zalo OA, SpeedSMS, OTP challenge tables, source, migrations, and historical audit remain intact, but they are not dependencies of Parent PIN login.
- `PARENT_PIN_PEPPER` is deployment secret material. This decision authorizes staging integration only; production rollout remains separately governed.

## Invariants

- PIN is exactly six decimal digits; `000000` is syntactically valid.
- Plaintext PIN, verifier, salt, pepper-derived material, session token, and provider credentials never enter logs or audit payloads.
- At most one current credential exists per Parent and credential version strictly increases on issue, reset, or change.
- Temporary credentials are one-time and cannot authorize member resources.
- Current Parent-to-Student authorization is still re-evaluated for every protected member request.
- Contact verification state is not silently changed by staff PIN issuance.

## Consequences

The authentication factor is now fully PINO-owned and provider-independent. Staff must perform an operational identity check before issue/reset and securely convey the returned temporary PIN exactly once. A separate future recovery or self-service reset design would require new authority.

## Supersedes / superseded by

This ADR supersedes OTP as the canonical Parent runtime authentication factor and supersedes the OTP-delivery dependency portions of ADRs 0019, 0031, and 0034. Their Parent identity, hash-only session, ninety-day absolute expiry, revocation, concurrent-session, Guardian revalidation, provider-history, and historical challenge decisions remain authoritative where compatible.

