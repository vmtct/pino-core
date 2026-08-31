---
title: Pinoria House Operational Rollout
document_type: FEATURE_SPEC
feature_id: pinoria-house-rollout
feature_kind: INTEGRATION_SLICE
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved locked rollout brief from 2026-08-26
surfaces: pino-core, pino-team-os
related_adrs: docs/adr/0036-pinoria-house-presence-and-staff-pin-authentication.md
code_modules: access-control, workforce, participation, pinoria, TOS Pinoria, Pinoria TV
---

# Pinoria House Rollout A-D

## Intent

Ship the smallest daily operational loop from staff identity to learner physical presence and a visible Pinoria TV response. The rollout order is fixed: A staff access/timekeeping, B learner House presence, C first-time canonical character provisioning, D the independent TV projection.

## Behavior

### A — staff access and timekeeping

- BO may manually create one staff record with access or import staff rows through the same governed onboarding command; invite automation is deferred.
- A staff operator enters a unique login identifier and PIN on TOS. PIN authentication is an application credential behind the configured Team perimeter, not authorization authority.
- Successful PIN authentication resolves an ACTIVE canonical Access User linked to an ACTIVE StaffMember. Core role/permission/scope evaluation remains authoritative.
- The initial `TOS Staff` role bundle is operational configuration, not a hard-coded role switch. It grants the existing self timekeeping and learner-arrival capabilities required by this rollout.
- Staff manually Check-in and Check-out. Canonical Workforce Timekeeping remains the source of truth; no shift, payroll, rounding, correction, or auto-checkout is added.

### B — House-wide learner physical presence

- Staff search ACTIVE learners by display name, independent of class or today's roster.
- Staff Check-in or Check-out one learner at a time.
- `StudentVisit` remains the transactional Core truth for House presence and is not Attendance or class participation.
- The visit mutation and an ordered Pinoria outbox event commit atomically. TV delivery failure never rolls back the visit.
- A TV client may read events after a cursor, but reconnect always reconciles from the current House snapshot. The product target is visible propagation under two seconds on a healthy local connection.

### C — canonical character provisioning

- A learner without a Pinoria character cannot complete first Check-in until staff selects one of exactly ten active complete preset templates.
- The chosen template is copied as canonical character configuration referencing asset IDs. Asset bytes are not duplicated.
- The canonical v1 slots are `hair`, `face`, and `outfit`; a preset may include other rendering layers required to be complete.
- Later Check-ins use the persisted character. No customization dialog or learner self-service is in this rollout.

### D — Pinoria TV

- TV is an independent read-only projection client.
- Check-in queues a short arrival performance, then the character joins ambient House movement/interactions.
- Check-out queues a short departure performance, then despawns the character.
- The runtime must remain usable with at least 40 simultaneous characters.
- Reconnect discards stale projection assumptions, loads the canonical snapshot, then resumes after the returned event cursor.
- Birthday, level-up, reward, inventory, shop, campaign, and milestone broadcasts are deferred.

## Domain Rules

1. Core owns identity, authorization, Timekeeping, StudentVisit presence, character profile, preset registry, and outbox ordering.
2. Team OS and TV never write Core-owned truth locally and never query D1 directly.
3. `physically present != attending a class`; no Session or Attendance is manufactured by House Check-in.
4. PIN proves a credential only. Every protected request still resolves current User/Staff status and current permission/scope.
5. PIN material is salted, slow-hashed, never logged, never returned after setup, and is rate-limited/locked on repeated failure.
6. Staff-only mutations derive the actor from the authenticated session and ignore client-supplied actor IDs.
7. First Check-in and first character provisioning are one atomic command. No open visit may exist without canonical character configuration after this migration.
8. One learner has at most one open StudentVisit globally under the existing participation invariant.
9. Outbox event sequence is monotonic per Center. Consumers deduplicate by event ID and reconcile after gaps or reconnect.
10. Prototype mock stores, relays, auth guards, and route-local business truth are not reusable runtime authority.

## UX Implications

- TOS uses the approved `PINORIA` app family and `TosShell`; learner actions do not appear in the pedagogy workspace.
- Primary flow is search-first. First-time Check-in opens a ten-preset selector; later Check-in is one action.
- TOS reports a successful Core Check-in even if TV delivery is delayed and labels TV state separately.
- TV provides connection/reconciliation state without exposing staff or learner private metadata beyond display name and character rendering configuration.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

- Access owns PIN credential/session identity; Workforce owns StaffMember and Timekeeping; Participation owns StudentVisit; new Core Pinoria module owns `PinoriaCharacter`, `PinoriaCharacterPreset`, and `PinoriaHouseEvent` outbox records.
- All canonical IDs are Core UUIDv7. Login identifiers, preset keys, asset IDs, event cursors, and UI keys are references.
- Cross-domain mutation is coordinated in a Core application service using owning-module contracts and one D1 atomic batch.

### F2. Access Control, Actor Context, and Trust Zone

- BO staff creation/import keeps existing onboarding permissions.
- PIN login is a private TOS authentication contract. Successful login issues an opaque, short-lived, revocable session cookie; the cookie contains no permissions.
- Staff Timekeeping retains `staff.timekeeping.record_self` / `staff.timekeeping.view_self`.
- learner search and presence/provisioning retain `student.arrival.manage` with Center resource context.
- TV snapshot/event reads use a separate deployment credential/service binding and are read-only; they do not reuse a staff PIN session.
- Missing/expired session, inactive User/StaffMember, scope mismatch, direct hidden API calls, and client actor spoofing deny server-side.

### F3. Lifecycle and Time

- PIN session: `ACTIVE -> EXPIRED | REVOKED`; UTC expiry and last-use instants.
- StudentVisit remains open until individual Check-out.
- Character is created once from a preset and remains canonical; later customization is outside scope.
- Outbox records are append-only with UTC `occurred_at`; snapshot returns current open visits plus a high-water cursor.

### F4. Mutation Safety, Idempotency, and Concurrency

- PIN setup/update, first provisioning + Check-in + outbox, and Check-out + outbox use protected D1 transactions/batches.
- Check-in/out commands require idempotency keys. Same key/fingerprint replays; mismatch conflicts.
- Existing open-visit constraint and expected version protect duplicate/concurrent operations.
- Outbox sequence uniqueness and event ID provide ordered deduplication. Snapshot is authoritative after gaps.

### F5. Audit and Change Provenance

- Audit `ACCESS_STAFF_PIN_CONFIGURED`, `ACCESS_STAFF_PIN_LOGIN_SUCCEEDED`, lock/revoke events, `PINORIA_CHARACTER_PROVISIONED`, `PINORIA_HOUSE_CHECKED_IN`, and `PINORIA_HOUSE_CHECKED_OUT`.
- Credential failure telemetry is security telemetry with redacted login identifier; raw PIN and hash never enter audit.
- Canonical mutation, audit, receipt, and corresponding outbox event commit atomically where applicable.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- staff-only, canonical Core truth, PIN/authorization separation, first-time provisioning gate, ten complete templates for rollout, individual Check-out, and TV read-only projection.

#### `POLICY`

- No new business policy runtime in this slice. PIN security thresholds are security configuration owned by Access, not Founder business policy.

#### `OPERATIONAL_DECISION`

- staff creation/import data, role bundle assignment, learner Check-in/out, and first preset selection.

#### `DEPLOYMENT_CONFIG`

- Team perimeter, cookie security, PIN hashing work factor, session TTL, TV binding/token, poll interval, asset origin, and production promotion.

### F7. Errors, Observability, and Operational Failure

- Stable failures cover invalid credentials, locked login, expired session, forbidden scope, learner not found/inactive, preset required/invalid, visit conflict/stale version, cursor gap, and Core unavailable.
- Correlation IDs cross Team OS/Core. Logs redact PIN, hashes, session tokens, staff PII, and unnecessary learner data.
- TV offline never reverses committed presence. Reconnect snapshot is the recovery path.

## Acceptance Criteria

- Manually provisioned staff can authenticate with login identifier + PIN, manually Check-in/out, and view own timekeeping history.
- Authorized staff can find an ACTIVE learner by name and individually Check-in/out at House scope.
- First Check-in blocks on exactly ten complete presets and persists one canonical character atomically with presence.
- A committed visit produces an ordered outbox event; snapshot/event APIs reconcile an offline TV without changing truth.
- TV renders arrival, ambient, and departure behavior and passes a 40-character deterministic runtime test.
- Direct endpoint, stale session, inactive actor, wrong Center, duplicate Check-in, invalid preset, and replay mismatch tests fail closed.
- No production promotion occurs without a separate explicit approval.

## Non-goals

Invite/OTP automation, custom role editor, learner/parent self Check-in, class/room presence, bulk/automatic Check-out, character customization UI, rewards, shop, inventory, campaigns, milestones, payroll, attendance settlement, and production deployment.

## Technical Readiness

Status: **COMPLETE — READY_FOR_IMPLEMENTATION**. Existing Workforce Onboarding/Timekeeping, Access, StudentVisit, Arrival Desk, private Core bindings, canonical shells, and the reviewed prototype visuals are sufficient. Implement additive migrations and contracts from current main. Selectively port only the visual/runtime files listed in the legacy intake; do not merge or cherry-pick the prototype branch.

## Related

- `docs/features/approved/workforce-timekeeping.md`
- `docs/features/proposals/workforce-staff-onboarding.md`
- `docs/features/approved/participation-attendance-visit-diary.md`
- `docs/features/approved/tos-access-control.md`
- `docs/features/intakes/pinoria-full-ui-v1-2026-08-26.md`
- `docs/adr/0036-pinoria-house-presence-and-staff-pin-authentication.md`

## Registry update requirement

Register `pinoria-house-rollout` as `APPROVED`, foundations `COMPLETE`, and `READY_FOR_IMPLEMENTATION` with its subordinate runtime handoff.
