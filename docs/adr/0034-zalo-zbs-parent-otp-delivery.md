# ADR 0034: Zalo ZBS delivers Parent OTP while Parent Auth owns challenge semantics

## Status

Accepted

## Context

Parent Auth already owns provider-neutral six-digit OTP challenges, five failed attempts, challenge supersession, delivery-failure cancellation, and ninety-day PINO Parent Sessions. ADR 0032 separately owns the fail-closed Zalo OA access-token lifecycle. The approved PINO ZBS template `627390` contains only the dynamic parameter `otp` and fixed recipient copy stating that the OTP is valid for fifteen minutes.

## Decision

- New Parent Auth challenges expire fifteen minutes after issuance. Existing persisted challenges retain their recorded `expires_at`. This supersedes only the ten-minute lifetime in ADR 0031.
- Production PHONE delivery uses Zalo ZBS Template Message through the provider-neutral `ParentOtpDeliveryPort`. Zalo is delivery infrastructure and never Parent identity or authentication authority.
- The exact approved template configuration is ID `627390` with `template_data` containing only `{ "otp": "<six decimal digits>" }`.
- Delivery resolves an OA access token only through the ADR 0032 `ZaloOaTokenService`. The delivery adapter never reads encrypted token state or refreshes credentials independently.
- The adapter sends once to the official send-by-phone endpoint. It uses ordinary default delivery, an opaque non-secret tracking ID, and no automatic retry after dispatch because an ambiguous outcome could duplicate the OTP message.
- Canonical PHONE identity remains normalized E.164. The adapter derives the provider representation without changing stored contact data. EMAIL remains canonical vocabulary but is explicitly unsupported by this adapter.
- Provider configuration is deployment configuration: `ZALO_PARENT_OTP_TEMPLATE_ID` and `ZALO_APP_ID` are non-secret; `ZALO_APP_SECRET` and `ZALO_TOKEN_ENCRYPTION_KEY` are secrets. No value enters Parent, contact, challenge, Policy Center, or learner state.
- Production must fail closed when provider configuration, OA authorization, or delivery is unavailable. It must never fall back to the local OTP capture adapter.

## Rationale

Aligning the server lifetime with fixed approved template copy prevents the recipient from being told that a still-displayed OTP is valid after Core has rejected it. Keeping Zalo behind the existing port preserves Parent Auth ownership, while single-attempt delivery avoids duplicate messages after ambiguous network outcomes.

## Consequences

- Template acknowledgement proves only that Zalo accepted the send request. It does not verify the OTP, authenticate a Parent, or issue a PINO session.
- Any delivery failure leaves the newly created challenge cancelled and unusable under existing Parent Auth behavior.
- Initial OA authorization/bootstrap, runtime configuration, secret installation, operational rate/bot protection, deployment, and live-message verification remain separate production release actions.

## Invariants

- OTP length remains six decimal digits, the failed-attempt limit remains five, and session expiry remains ninety absolute days with no sliding extension.
- Raw OTP, phone, OA tokens, encryption secrets, and Parent session secrets do not enter logs, audit payloads, or provider tracking IDs.
- One challenge issuance performs at most one ZBS send attempt.
- No Zalo UID, Social Login, follow state, or provider identity becomes canonical Parent authority.

## Supersedes / superseded by

This ADR supplements ADR 0032 and supersedes only ADR 0031's ten-minute challenge lifetime and earlier documentation that left the production OTP provider unselected.
