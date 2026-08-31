---
title: Pinoria House Rollout A-D Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: pinoria-house-rollout
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Pinoria House Rollout A-D spec
parent_spec: docs/features/approved/pinoria-house-rollout.md
---

# Pinoria House Rollout A-D Runtime Handoff v1

## Purpose

Implement the locked A-D rollout as two coordinated, unmerged branches from current Core and Team OS main. This handoff authorizes local implementation and CI validation only.

## Scope

- Extend governed staff onboarding with optional staff login identifier + PIN provisioning and bounded manual CSV import through the same command semantics.
- Add private staff PIN login/session contracts and Team OS secure-cookie adapter while preserving current Core authorization.
- Reuse canonical Workforce Timekeeping for manual self Check-in/out/history.
- Add learner name search, character preset/profile persistence, atomic House Check-in/out + audit + receipt + ordered outbox, and snapshot/events reads.
- Rebuild TOS Pinoria from current `TosShell` and selectively port approved visual/runtime code for arrival, ambient, and departure.
- Add deterministic 40-character and reconnect reconciliation tests.

## Non-goals

No production/shared mutation, deployment, invite flow, custom-role UI, parent/learner auth, class Attendance changes, customization dialog, reward/shop/campaign features, or wholesale prototype merge.

## Dependencies and prerequisites

Consume `workforce-staff-onboarding`, `workforce-timekeeping`, `tos-access-control`, and `participation-attendance-visit-diary` at their current registered contract states. Core base must be rebased from local `48bc4ba` to canonical `3316823` before remote PR because the private Git ref was unavailable in the sandbox; the missing commits touch only staging diagnostics.

## Module and ownership boundary

Access owns PIN credentials/sessions; Workforce owns staff/timekeeping; Participation owns StudentVisit; Pinoria owns presets, character configuration, outbox, and projection DTOs. A narrow `PinoriaHouseService` coordinates owning services/statements. Team OS calls private Core bindings only.

## Canonical model and contracts

- `access_staff_pin_credentials(user_id, login_identifier, salt, verifier, failed_attempts, locked_until, version, timestamps)`.
- `access_staff_pin_sessions(id, user_id, token_hash, expires_at, revoked_at, timestamps)`.
- `pinoria_character_presets(id, key, label, config_json, active, sort_order, timestamps)` seeded with exactly ten templates.
- `pinoria_characters(id, student_profile_id UNIQUE, source_preset_id, config_json, version, timestamps)`.
- `pinoria_house_events(id, center_id, sequence, event_type, student_profile_id, visit_id, character_id, occurred_at, payload_json)` with unique `(center_id, sequence)`.
- Private contracts: login/logout/session resolution; learner search; presets; Check-in/out; House snapshot; events after cursor.

## Persistence and migration

One additive migration after current `0041`. Protect unique login identifier, session token hash, canonical character per learner, ten unique preset keys, and ordered event sequence. No asset bytes or prototype mock state enter D1. Fresh migration portability must pass.

## Access and trust boundary

PIN endpoints are private Team OS/Core contracts behind the configured perimeter. PIN session token is opaque, hashed at rest, delivered only as `HttpOnly`, `Secure`, `SameSite=Strict` cookie. Every protected command resolves current User, linked active StaffMember, surface entitlement, permission, and Center scope. TV uses a distinct read-only binding contract. Never accept actor/user/staff IDs from the browser as authority.

## Lifecycle and time

Use UTC for credentials/sessions/events and Center-local dates only where existing Timekeeping requires them. Open/close StudentVisit lifecycle remains canonical. Character is provisioned once. Events are append-only; consumers reconcile from snapshot high-water cursor.

## Mutation safety, idempotency, and concurrency

Use D1 constraints and atomic batches. First provisioning + visit + audit + outbox + receipt is one commit. Check-out validates visit version and commits audit/outbox/receipt atomically. Login failure counters update safely; repeated failures lock the credential. Never use read/check/write as the sole invariant.

## Audit and provenance

Emit the events named by the parent spec without credential material. Presence/character audit and outbox state share the mutation transaction. Preserve request/correlation IDs.

## Policy and configuration implications

All classifications follow the parent spec. No Policy Center seed. Security work factor/TTL/lock threshold and TV delivery settings are deployment configuration.

## Team Surface Decision

```yaml
surface: TOS
primary_device: MOBILE
tos:
  app_family: PINORIA
  entry_context: authenticated staff at the House arrival desk
  footer_items: [Home, Pinoria]
  theme: pinoria
  primary_action: Search learner then Check-in or Check-out
  capture_requirements: first-time preset selection only
bo:
  sidebar_group: Workforce
  subnavigation: Staff
  primary_layout: FORM
shared:
  permission_context: current Core User/Staff link, TOS entitlement, self timekeeping permissions, student.arrival.manage
  cross_domain_links: Center, StudentProfile, StudentVisit, Workforce Timekeeping
founder_layout_review: APPROVED
```

TV is an independent full-screen projection, not a new TOS/BO navigation family.

## Errors and observability

Return stable non-secret codes for every parent-spec error. TV exposes connection/reconciling/live state only. Include request IDs and never log credential/session material.

## Required tests

- PIN hashing/session/lockout/revoke/expiry and inactive/unlinked/permission denial.
- onboarding/import validation and no partial staff/access/PIN graph.
- learner search authorization and accent-insensitive name behavior where D1 supports the normalized search field.
- first preset required, invalid preset, replay, duplicate Check-in, stale Check-out, atomic rollback, ordered outbox.
- snapshot + event cursor reconnect/gap reconciliation.
- Team OS API cookie boundary, search-first/preset flow, app-family boundary.
- TV arrival/departure queue, deterministic ambient layout and 40-character capacity.

## Validation commands

Core: focused Vitest, `npm run verify`, and fresh isolated migrations. Team OS: `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`.

## Rollout and rollback safety

Prepare coordinated branches/commits only. Migrations are additive but production application requires an exact-candidate staging/release plan. No production promotion, D1 mutation, Worker deploy, DNS/Access change, or asset publication is authorized.

## Implementation stop conditions

Stop if current main cannot be rebased without semantic conflict, D1 cannot protect the atomic invariants, a required permission is absent, PIN would bypass canonical authorization, the prototype requires stale mock/auth/runtime code, or any step needs shared/production mutation.

## Definition of Done

Both worktrees contain aligned contracts, migrations, UI/TV implementation, tests, docs, and green local gates; prototype intake boundaries are honored; exact diffs have no unresolved P0/P1; branches remain unmerged and production remains unpromoted.

## Independent audit

A fresh reviewer must compare this spec/handoff with both repository diffs, migrations, authorization, tests, surface placement, 40-character behavior, reconciliation, and production exclusions before staging or merge readiness.
