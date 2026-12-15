---
title: IAP Core application admission — PAP-2826
spec_status: APPROVED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Founder-approved PAP-2823 ADR A1–A7, 2026-12-15; isolated source only
surfaces: pino-core
related_specs:
  - docs/features/approved/tos-access-control.md
---

# IAP Core application admission — PAP-2826

Extension of existing PLT-ACCESS / tos-access-control (not another Team surface). Jira: https://vmtct97.atlassian.net/browse/PAP-2826. Reuse ADR 0040 canonical password authentication and the active GLOBAL system Founder predicate. Initial IAP admission is Founder only; no new ACL permission, role, user database or implicit Team entitlement. Staging only. Existing Founder gateway, Quote Operator and Public Viewer remain untouched.

## Platform Foundations Review
- F1 Canonical identity: AccessPrincipal from StaffPasswordService, no browser-supplied actor. Core owns credentials/session lifecycle. IAP owns application admission and presentation.
- F2 Trust zone: private Core binding only; exact staging origin and IAP web audience. Dedicated non-exportable AES-GCM key isolates the envelope from raw Team bearer tokens. Existing canonical Founder predicate (authorizeFounderHo currently expresses the predicate; no HO feature admission is conferred). Fresh status + Founder predicate on each authorization. No protected action for invalid, expired, revoked, inactive, non-Founder or password-change-required session. Never hand underlying Core token to the browser.
- F3 Lifecycle: separate Core login per IAP device/browser; opaque sealed application session expires at the earlier of canonical Core expiry or 24h (existing IAP maximum). No cross-host SSO exchange, native device key storage or silent refresh in S02. Logout revokes only its underlying Core session. Lost/expired envelopes cannot authenticate. Password reset/revoke-all invalidates underlying session. Clock in UTC.
- F4 Mutation: reuse Core atomic login/revocation; denied post-login issuance revokes the just-issued session. No writes for admission status. No direct D1, schema change or new session store. Key provisioning/rotation is separate admitted configuration, never generated in source.
- F5 Audit: canonical login/revoke remains authoritative; status supplies the verified canonical user ID only for downstream actor attribution. No credential/token logging. Quote command audit not in this slice.
- F6 Invariants: deny-by-default, fixed Staging host and explicit audience, no Production, no implicit Team or Quote grants. No business policy change.
- Integration and UX: existing Staging gateway must bind a dedicated Core entrypoint, validate origin/CSRF/rate limit and keep sealed envelope in host-only HttpOnly Secure cookie. Native P30/session transport and explicit Quote authority enforcement remain S04/S05; Public Viewer independent.
- No live credential provisioning, deployment or grant admitted by isolated candidate. Shared entrypoint integration, runtime key and protected CI/CD require fresh custody and gates. This candidate adds no production runtime path.


# PAP-2831 — Core service binding & native IAP Staging admission

Founder approved A1–A7 and exact Gate1A efca5555. Source-only integration: additive private named RPC, deny-by-default Staging, dedicated key configured separately, no public route, existing Team and Founder unchanged. Transport boundary accepts exactly origin/email/password or origin/session; no arbitrary actor, sanitizes all error payloads; no bootstrap or recovery. Source registration extends approved PLT-ACCESS contract. Named source export retains the shared greenfield guard and Staging-only admission; runtime activation is not authorized by export alone. Runtime binding, key provisioning, protected CI/CD and authenticated positive/negative M1B are separate from local synthetic evidence. No Quote command binding or Production change.
