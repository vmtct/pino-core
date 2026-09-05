---
title: ADR 0040 - First-party staff password authentication
status: accepted
date: 2026-09-03
spec_status: APPROVED
implementation_status: PARTIAL
canonical_repo: pino-core
---

# ADR 0040: First-party staff password authentication

## Context

PINO Staff onboarding now needs the applicant to choose a password in the registration form and later authenticate without requiring a Google identity or Cloudflare Access identity mapping. The canonical `User`, `StaffMember`, roles, permissions, scopes, and authorization semantics already exist in Core and must remain provider-independent.

ADR 0036 added a six-digit Staff PIN for fast operations. That PIN is useful on shared operational devices but is too weak and too constrained to remain the primary account credential.

## Decision

1. First-party local password credentials become the target primary authentication method for PINO Staff accounts.
2. The password credential maps directly to canonical `access_users`; Google IDs and Cloudflare Access IDs are not canonical identity and are not required in the target state.
3. A Staff applicant chooses the password during registration. Only a salted, peppered password verifier may be persisted; plaintext or reversibly encrypted passwords are forbidden.
4. Approval activates/provisions the canonical User, role/scope assignments, and local password credential atomically. A pending registration cannot authenticate.
5. Password login issues an opaque Core session. Authorization is always resolved fresh from canonical User/Role/Permission/Scope state; sessions carry no effective permission set.
6. Staff PIN remains optional quick authentication for shared-device workflows. It does not replace the account password and does not grant authorization by itself.
7. Cloudflare Access remains a transitional ingress only until local-password login, session cookies, Founder recovery, and current Team surface authorization have end-to-end release evidence. It is then removed rather than kept as permanent dual-auth.

## Security contract

- Password length: 10–128 characters; no composition gimmicks.
- Verifier: PBKDF2-HMAC-SHA256 with a per-credential random salt, server-side pepper, and governed iteration count.
- Login failure: generic credential errors, bounded constant-work verification for unknown identifiers, five failures then a 15-minute lockout.
- Session: random opaque 256-bit token; only SHA-256 token hashes persist; password sessions expire after 30 days and are revocable.
- Staff/User suspension continues to fail closed through current authorization state.
- Secrets are deployment configuration, never policy or canonical identity.

## Supersession

This ADR supersedes the Cloudflare-specific authentication decision in `docs/features/approved/tos-access-control.md` and invariant 9 in `docs/access-control-doctrine.md` for the target architecture. It also narrows ADR 0036: Staff PIN remains approved, but only as optional shared-device quick authentication rather than the primary Staff account credential.

It does **not** supersede Core authorization, Founder protection, User/Staff separation, scope semantics, permission registry governance, audit requirements, or Team surface entitlement.

## Consequences

- `PLT-ACCESS` owns password hashing, credential lifecycle, sessions, authentication failure controls, and principal creation.
- `WFM-ONB` owns registration/approval UX and composes the Access-owned credential material into the approval transaction.
- Existing Cloudflare external-identity tables and verifier code remain temporarily for safe cutover and are removed only after replacement evidence.
- A separate cutover must provision a local Founder recovery credential before Cloudflare Access can be disabled.
