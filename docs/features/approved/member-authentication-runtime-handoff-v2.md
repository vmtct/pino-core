---
title: Parent PIN Authentication Runtime Handoff v2
feature_id: member-authentication
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/member-authentication.md
related_adrs: docs/adr/0035-parent-pin-authentication.md
---

# Parent PIN Authentication Runtime Handoff v2

## Purpose

This handoff materializes the Founder-approved replacement of OTP as the canonical Parent runtime login factor. It supersedes conflicting OTP-factor and provider-dependency instructions in v1 while preserving historical OTP/Zalo/SpeedSMS persistence, source, migrations, and audit.

## Scope

Implement Parent PIN credentials, lockout, temporary and persistent lifecycle, restricted change authorization, public PIN login/change routes, private staff issue/reset commands, hash-only session lineage, staging secret/configuration, tests, and staging-only E2E.

## PAP-2211 M3 — Person-root Student context

On an existing authenticated Parent PIN session, return the deduplicated union of active Student actors explicitly linked to the same canonical Person as the active Parent and active Students in that Parent's current effective Guardian relationships. Resolve Person IDs only through the canonical Parent/Student identity views. Never match by phone/mobile, name, DOB, email, or client-supplied ID.

Use the same union in GET /v1/member/students and ParentStudentAccessService.requireParentCanAccessStudent so every protected read revalidates the Parent, Student, Person link, or Guardian interval. Apply the same candidate union to the private Afterschool Student projection while preserving its active Center and enrollment filters.

Keep Parent PIN, Parent principal, parent_user_id session lineage, expiry/revocation, cookies, and existing authorization semantics. Do not add independent Student/Guest authentication, credential issuance, Staff access, or a new session.

## Non-goals

No production migration, secret, deploy, or enablement; no Parent frontend; no self-service forgot-PIN flow; no generic credential framework; no OTP/Zalo/SpeedSMS deletion or new provider send; no contact-verification mutation.

## Dependencies and prerequisites

Existing `parent_users`, active-owner `parent_contact_identifiers`, opaque `parent_auth_sessions`, Guardian authorization, Staff Access Control, audit, D1 atomic writer, and Cloudflare secret bindings remain prerequisites.

## Module and ownership boundary

Identity owns Parent credentials, Parent sessions, and public/member application contracts. Access Control owns Staff principal and `identity.parent_pin.manage` authorization. BO transport adapts the private command only. Provider integrations remain preserved edges and are never imported into PIN login.

## Runtime contract

- `POST /v1/parent-auth/pin/login` accepts PHONE, identifier value, and exactly six decimal digits.
- A valid persistent credential issues the existing opaque ninety-day Parent session.
- A valid one-time 72-hour temporary credential issues only a 15-minute `PIN_CHANGE_REQUIRED` token.
- `POST /v1/parent-auth/pin/change` accepts only that restricted token, replaces the credential with fresh salt/hash and no expiry, consumes the restricted token, and issues a full Parent session.
- Default Worker requests to the historical OTP challenge/verify routes return `410 PARENT_OTP_LOGIN_RETIRED`; injected compatibility tests retain the preserved OTP service behavior without composing a provider into runtime login.
- Restricted tokens never resolve as member principals and cannot access member, BO, or TOS resources.
- Unknown/inactive/retired/missing/wrong/expired/revoked/locked cases return the same public invalid-credential contract.
- Five consecutive failures lock for 15 minutes; successful authentication and reset clear the failure state.

## Staff contract

Private BO application commands `ISSUE_INITIAL_PARENT_PIN` and `RESET_PARENT_PIN` require `team.bo.access` plus GLOBAL `identity.parent_pin.manage`. They require an ACTIVE Parent, generate and return the temporary PIN once, and audit only actor, target, credential version, and expiry. Reset revokes all active Parent sessions.

## Persistence and migration

Migration `0038_parent_pin_authentication.sql` adds the one-current-credential table, dedicated restricted-session table, and additive PIN lineage for the preserved Parent session table. Derivation is HMAC-SHA-256 with secret `PARENT_PIN_PEPPER`, then PBKDF2-HMAC-SHA-256 with a random salt and exactly 100,000 iterations. Plaintext and secret material are never persisted or audited.

## Access and trust boundary

Anonymous PHONE+PIN login returns only uniform authentication outcomes. Restricted change tokens authorize only PIN change. Full Parent sessions retain relationship-based member authorization and never confer BO/TOS access. Staff issue/reset require verified Access identity, BO entry, and GLOBAL `identity.parent_pin.manage`.

## Lifecycle and time

Temporary PIN: 72 hours and one use. Restricted change authorization: 15 minutes and one use. Lockout: 15 minutes after five consecutive failures. Persistent PIN: no ordinary expiry. Full Parent session: existing 90-day absolute expiry. Reset invalidates active full and restricted sessions.

## Mutation safety, idempotency, and concurrency

D1 constraints enforce one credential, temporary/persistent shapes, hash-only tokens, and immutable session lineage. Conditional atomic batches couple credential change/reset, session transitions, and audit. Optimistic predicates and unique restricted lineage fail closed under races.

## Audit and provenance

Issue, reset, change, and full-session issuance retain canonical actor/target/version provenance. PIN, hash, salt, pepper-derived material, bearer tokens, and full phone never enter audit payloads.

## Policy and configuration implications

PIN shape, derivation, lifetimes, attempt limit, and lockout are approved invariants. `PARENT_PIN_PEPPER` is deployment configuration and a Cloudflare secret. No Policy Center state is introduced.

## Errors and observability

Unknown phone, inactive Parent, retired contact, missing/revoked/expired credential, wrong PIN, consumed temporary credential, and lockout collapse to one public invalid-credential error. Missing/invalid pepper fails closed. Diagnostics must never expose phone, PIN, verifier, salt, pepper, token, or stack material.

## Required tests

Cover the Founder matrix for HMAC/PBKDF2/salt/parent binding, exact PIN format, issue/audit redaction, enumeration-safe login, five-attempt lockout, one-time temporary flow, restricted authorization isolation, change/version/session issuance, reset/session revocation, Staff permission enforcement, provider-free composition, migration portability, and preserved OTP/Guardian/member behavior.

## Validation commands

Run `npm run types`, `npm run migrate:local`, focused Parent PIN/OTP/member/BO tests, and `npm run verify`. Staging must additionally prove migration 0038, secret presence only, exact deployed source, restricted-to-full E2E, audit actions, and unchanged contact verification state.

## Foundation summary

- **Authority/identity:** Identity owns Parent PIN credential state; PHONE is a lookup identifier, not canonical identity.
- **Access/trust:** login is public and enumeration-safe; change is restricted-member; issue/reset are private authorized BO commands.
- **Lifecycle/time:** temporary 72 hours, restricted authorization 15 minutes, full session 90 absolute days, lock 15 minutes.
- **Mutation safety:** D1 constraints, optimistic predicates, unique lineage, and atomic batches protect versioning, one-time use, lockout, reset, session issuance, and audit.
- **Audit:** issue/reset/change and full-session issuance are audited without PIN/hash/salt/pepper.
- **Configuration:** PIN format and lifetimes are invariants; `PARENT_PIN_PEPPER` is deployment config, never Policy Center state.
- **Errors:** public credential failures are uniform; missing pepper fails closed.

## Rollout and rollback safety

Local implementation and staging-only integration are authorized. Production migration, secret installation, deployment, and public enablement are forbidden until a separate governed release task.

Rollback disables the new consumer route/deployment while preserving migration 0038 data and historical OTP/provider state; no destructive down migration is authorized.

## Implementation stop conditions

Stop if the required HMAC-then-PBKDF2 construction is unavailable, contact verification becomes necessary for member authorization, a new provider send is required, Staff authorization cannot use canonical Access Control, migration 0038 cannot preserve existing sessions, secrets would be exposed, or any P0/P1 security/privacy defect remains.

## Definition of Done

The exact schema, crypto, lifecycle, lockout, private commands, public/restricted routes, permission, audit, provider independence, deterministic tests, full repository verification, local commit, staging-only migration/secret/deploy, and governed E2E all pass with no production mutation or secret/PIN exposure.

## Independent audit

A fresh reviewer must compare this approved spec/handoff and ADR 0035 against migration 0038, Identity/Access/transport source, and tests before any publication or production release. Production requires a separate exact-candidate audit and explicit approval.
