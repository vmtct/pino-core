# ADR 0032: Fail-closed Zalo OA token lifecycle

## Status

Accepted

## Context

Parent authentication remains provider-neutral, but production PHONE OTP delivery will require Zalo ZBS Template Message infrastructure. Zalo OA access credentials rotate through `POST https://oauth.zaloapp.com/v4/oa/access_token`. The current official contract requires `secret_key` plus form fields `refresh_token`, `app_id`, and `grant_type=refresh_token`; every successful response replaces both access and single-use refresh tokens.

The provider documents a 25-hour access-token lifetime and three-month refresh-token lifetime. Its example and property table disagree between `expires_in` and `expire_in`, and the OAuth endpoint does not publish a complete refresh-error taxonomy. That provider-edge ambiguity cannot safely become business or Parent Auth behavior.

## Decision

- Zalo OA tokens are PINO integration credentials owned by a narrow `src/integrations/zalo-oa` boundary. They are not Parent, Student, Staff Access, Policy Center, or Zalo-login identity.
- D1 stores one current state for integration key `PINO_PARENT_OTP`. Access and refresh tokens are encrypted independently with AES-256-GCM and fresh 96-bit IVs. The encryption key and Zalo App Secret remain Worker secrets outside D1; the Zalo App ID is non-secret deployment configuration.
- The canonical state is exactly `ACTIVE | REAUTH_REQUIRED`. Exact refresh-token expiry is intentionally not persisted because the refresh response does not provide an authoritative expiry instant. The published three-month lifetime remains an operational reauthorization risk.
- Access-token expiry is stored as the canonical UTC `access_expires_at` instant. The provider edge accepts `expires_in` or `expire_in`; when both exist they must be equal positive integers. Neither spelling enters persistence.
- A five-minute infrastructure refresh skew triggers on-demand rotation. A 15-second D1 lease guarded by `token_version` ensures only one Worker may dispatch the current single-use refresh token. Lease losers boundedly re-read and either use the winner's version or return busy.
- Local failures proven to occur before `fetch` dispatch release the lease and preserve `ACTIVE` state. Once `fetch` is invoked, every outcome lacking a complete valid replacement pair is `DISPATCHED_UNCERTAIN` and transitions to `REAUTH_REQUIRED` without retry.
- A successful provider response is encrypted and atomically replaces the pair under the prior version and lease ID. `token_version` increments once and the previous refresh token is no longer active authority.
- Provider error codes may be retained only as bounded, redacted diagnostics. Correctness never depends on undocumented provider classifications.
- Bootstrap is application-only authority. It cannot overwrite an existing state. Explicit reauthorization may replace only `REAUTH_REQUIRED` state with a fresh officially obtained pair. No HTTP bootstrap route or OAuth callback is introduced here.
- Bootstrap, successful rotation, and reauthorization-required transitions emit bounded integration audit events without token, ciphertext, app-secret, encryption-key, or Parent data.

## Failure and recovery doctrine

Zalo may rotate a token successfully while PINO fails before durably storing the replacement. No D1/provider transaction can eliminate that crash window, and Core does not claim exactly-once rotation across it. The Worker attempts to persist `REAUTH_REQUIRED`; if even that write fails, a later resolver may still observe the old pair. Its one attempted refresh will itself fail or remain uncertain and must then transition to `REAUTH_REQUIRED`. The old refresh token is never blindly retried within an operation.

Recovery from `REAUTH_REQUIRED` is manual and governed: an operator completes the official OA authorization flow, obtains a fresh valid pair, and invokes a future protected bootstrap transport. A long-idle integration may also require this recovery after the provider's published three-month refresh-token lifetime. A future Cron may call the same resolver proactively; this decision creates no Cron binding or second refresh algorithm.

## Consequences

- Credential safety may reduce availability after ambiguous provider outcomes.
- F1C2Z1 may consume only the resolved access token and remains responsible solely for Template Message delivery configuration and mapping.
- No ZBS message endpoint, template ID, template data, Parent Auth lifecycle change, permission, role, or Policy Center state is introduced by this foundation.
- Required future deployment configuration is `ZALO_APP_ID` (non-secret), `ZALO_APP_SECRET` (secret), and `ZALO_TOKEN_ENCRYPTION_KEY` (secret, 32 random bytes encoded for injection).

## Invariants

- Plaintext provider tokens and encryption secrets never enter D1, audit, command receipts, logs, or source control.
- Exactly one provider refresh attempt is permitted for an acquired token version.
- A post-dispatch incomplete result always fails closed to `REAUTH_REQUIRED`.
- `REAUTH_REQUIRED` returns no access token and performs no refresh.
- Parent authentication and authorization remain provider-neutral.
