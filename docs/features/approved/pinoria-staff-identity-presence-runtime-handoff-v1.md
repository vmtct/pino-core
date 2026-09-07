---
title: Staff Pinoria Identity & Presence Runtime Handoff v1
feature_id: pinoria-staff-identity-presence
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/pinoria-staff-identity-presence.md
---

# PNR-SELF Runtime Handoff v1

## Current implementation state
`F0-STAFF-IDENTITY` has an Engineering candidate that materializes neutral `Person`, explicit StudentProfile/StaffMember relationships, one `PinoriaSelf` per Person, and learner-character compatibility anchoring.

`F2-WFM-TIME-PRESENCE` also has an Engineering candidate stacked on that exact F0 identity substrate. It adds an additive unified Pinoria presence event/projection stream, dual-writes learner House transitions into that stream, bridges successful Staff Timekeeping check-in/out through a bounded Pinoria planner inside the existing D1 atomic write, supports optional replay receipts without changing legacy no-key behavior, and exposes additive unified snapshot/event reads for later F3 TV cutover. The current TV `snapshot/events` methods remain learner-compatible and unchanged; F3/F1/F4/F5 are not implied complete.

F0 uses migration slot `0086` in its Engineering branch after inspecting the live global queue: current main through 0080; WFM-EXC 0081; WFM-TIME correction 0082; and three stale queued migration packets that Merge Tower must serialize ahead of F0. F2 provisionally follows with `0087_pinoria_unified_presence.sql`. Both numbers are dependency-order reservations, not permission to bypass Merge Tower migration reconciliation. If the queue changes before merge, Merge Tower must renumber the affected migrations and refresh the schema epoch rather than creating duplicate identity or presence substrates.

The F2 projection deduplicates ambient presence by `centerId + pinoriaSelfId`: `0 -> 1` emits ARRIVAL, `1 -> N` and `N -> 1` append reconciliation markers only, and `1 -> 0` emits DEPARTURE. Snapshot truth comes from currently open `StudentVisit` and `TimekeepingSession` rows in one bounded query and includes display-safe character config plus current loadout. Staff-only Self is valid even when no character exists yet; Staff character/Wardrobe materialization remains F4 authority. Historical Timekeeping correction stays outside the live check-in/out bridge and must remain non-transitioning when the separately governed correction packet is reconciled.

## Purpose
Implement Staff participation in the same canonical Pinoria identity and House-presence world as learners and other Person roles, while preserving Workforce and Participation as source-domain authorities.

## Scope
Engineering may change `vmtct/pino-core` and `vmtct/pino-team-os` only. Authorized packets are:
- F0 Staff identity resolution and additive Person/PinoriaSelf substrate;
- F2 WFM-TIME -> Pinoria presence bridge and unified projection;
- F3 unified learner/Staff TV actor runtime;
- F1 bounded BO Staff Pinoria read surface;
- F4 Staff Wardrobe reuse after canonical WARD dependencies are ready;
- F5 composed lifecycle E2E closure.

Do not merge, deploy staging/production, mutate production D1, run production migration operators, or modify Founder. Stop at `DEV_HANDOFF_READY / PRE-INDEPENDENT-AUDIT`.

## Non-goals
No payroll, scheduling redesign, shift registration, unscheduled check-in exception implementation, learner Ward 1-of-3 redesign, new Pinoria economy, Staff companion progression, Wish/gacha, Staff achievements, Founder UI, production release, or TV device-principal redesign unless separately approved.

## Dependencies and prerequisites
Before each material packet, re-read exact live main and current authority for:
- ADR 0037 umbrella Person/Pinoria ownership;
- `PNR-HOUSE` House snapshot/event projection;
- `WFM-TIME` assignment-required check-in and current TimekeepingSession implementation;
- `PLT-ACCESS` Staff/Manager authorization;
- Team `/check-in`, `/pinoria-tv`, layered House runtime and arrival handoff;
- `PNR-WARD` current main plus pending F2/F3 dependency state before F4 only.

F4 is a deferred packet dependency and must not block F0/F2/F3. Do not reuse stale SHAs or stale migration numbers.

## Module and ownership boundary
Shared Platform owns neutral Person identity and the one-Person/one-Pinoria-Self invariant. Pinoria owns PinoriaSelf, character/loadout and canonical House projection/event semantics. Workforce owns StaffMember and TimekeepingSession. Participation owns StudentVisit. Access owns principal/authorization. Team OS is presentation/orchestration only and persists no canonical identity, presence or Ward truth.

Do not introduce `StaffPinoriaProfile`, `StaffVisit`, Staff-only Ward tables, or a Staff TV engine. Do not import a foreign persistence adapter across Core modules for convenience; use the existing bounded application/orchestration pattern.

## Canonical model and contracts
F0 resolves `StaffMember -> Person -> PinoriaSelf`. Existing learner-linked Persons reuse the exact same Self. Identity linking is explicit canonical evidence only; display name, email, phone or mutable labels must never silently merge roles.

The unified presence contract must carry semantics equivalent to:
- `actorType: LEARNER | STAFF`;
- `pinoriaSelfId`;
- `sourceType: STUDENT_VISIT | TIMEKEEPING_SESSION`;
- `sourceId`;
- `centerId`;
- display-safe name;
- canonical character and available loadout;
- arrival instant;
- optional learner/staff lineage IDs.

For one `centerId + pinoriaSelfId`, render at most one ambient actor. Active source-count transitions are: `0 -> 1` ARRIVAL, `1 -> N` retain actor, `N -> 1` retain actor, `1 -> 0` DEPARTURE/removal.

## Persistence and migration
Prefer additive schema. Current learner-anchored `pinoria_characters.student_profile_id` and learner-specific House event/projection columns are compatibility state and may remain during migration. Add the smallest neutral Person/PinoriaSelf bridge plus generic source lineage needed to realize ADR 0037; preserve historical learner data.

Durable event uniqueness must be equivalent to `(source_type, source_id, event_type)`. Concurrent Self creation must converge through DB uniqueness. Inspect current main plus queued migrations immediately before each packet; do not reserve numbers from chat history.

## Access and trust boundary
Staff self-read is exact authenticated Staff only. Manager BO reads obey existing workforce/staff permission and scope semantics. Browser-provided PinoriaSelf IDs never establish authority. TV stays read-only behind its existing presentation authority and receives only display-safe character/loadout/actor/presence fields.

Do not expose salary, payroll, private contacts, bank data, identity documents, IP evidence, assignment-sensitive metadata or full Workforce audit data.

## Lifecycle and time
Staff ARRIVAL occurs only when canonical `checkInSelf` successfully opens the source TimekeepingSession after all existing assignment/network/policy gates. DEPARTURE occurs only when canonical checkout closes it. Login, page view, availability, assignment changes, failed check-in, historical correction and background synchronization never create Pinoria scenes.

Snapshot derives current Staff presence from open TimekeepingSession plus resolvable Pinoria Self, not recent events. Cursor remains monotonic across learner and Staff events. TV offline never blocks a successfully committed Timekeeping transition.

## Mutation safety, idempotency, and concurrency
Check-in/out state, Workforce audit, Pinoria source event, projection stream and replay receipt must be transactionally consistent using existing D1 atomic patterns. A committed OPEN TimekeepingSession must not silently lose its Staff ARRIVAL.

Retry after a committed response is lost returns the canonical result without duplicate session/event/actor. Concurrent check-in preserves WFM-TIME one-open-session semantics. Checkout retry produces one DEPARTURE. Historical correction uses a separate non-transition path. Duplicate consumers/reconnect are reconciled by snapshot + cursor.

## Audit and provenance
First Pinoria Self creation uses existing Pinoria identity audit conventions. Preserve existing Workforce check-in/out audit semantics. Operational evidence may include bounded source type/id, actor type, pinoriaSelfId, event type, request/idempotency identity and cursor. Pure reads do not add noisy audit unless current doctrine requires it. Never log sensitive Staff fields.

## Policy and configuration implications
`One Person -> one Pinoria Self`, source-lineage mapping, no correction replay, and one ambient actor per Center+Self are invariants, not configurable policy. Assignment eligibility and Timekeeping decisions remain WFM-TIME. Staff marker/copy/timing and motion are presentation configuration. No new Founder Policy Center control is introduced.

## Team Surface Decision
F3 uses the existing TOS Pinoria TV surface; no navigation change is authorized. F1 uses existing `BO -> Workforce -> Staff` detail and adds a read-only `Pinoria` section; no new top-level BO destination is authorized.

F3:
```yaml
surface: TOS
primary_device: DESKTOP
tos:
  app_family: PINORIA
  entry_context: /pinoria-tv
  footer_items: []
  theme: pinoria
  primary_action: read-only House presentation
  capture_requirements: none
bo:
  sidebar_group: NONE
  subnavigation: none
  primary_layout: NONE
shared:
  permission_context: existing TV presentation authority
  cross_domain_links: canonical Pinoria projection only
founder_layout_review: APPROVED
```

F1:
```yaml
surface: BO
primary_device: DESKTOP
tos:
  app_family: NONE
  entry_context:
  footer_items: []
  theme:
  primary_action:
  capture_requirements:
bo:
  sidebar_group: Workforce
  subnavigation: Staff detail
  primary_layout: SPLIT_VIEW
shared:
  permission_context: existing workforce/staff manager scope plus bounded Pinoria read
  cross_domain_links: StaffMember -> Person -> PinoriaSelf
founder_layout_review: APPROVED
```

## Errors and observability
Prefer existing domain errors. Add stable Pinoria-specific reasons only if required for unresolvable Self, invalid source, source collision or missing actor; Team must never receive raw SQL/constraint text. Logs/metrics may carry bounded IDs, event type and cursor. Server restart, duplicate delivery, TV offline and reconnect must converge to snapshot truth.

## Required tests
Core:
- Staff-only Person -> one Self;
- former learner -> Staff reuses exact Self;
- multi-role/repeated/concurrent Self resolution;
- assignment-valid check-in -> one session + one ARRIVAL;
- missing assignment -> no session/event;
- retry/concurrent check-in -> one canonical session/presence;
- checkout retry -> one DEPARTURE;
- historical correction -> no new event;
- unified snapshot/cursor mixed learner+Staff;
- one Center+Self with multiple sources -> one actor lifecycle;
- self/manager authorization and privacy projection.

Team:
- Staff actor parsing with learner legacy compatibility;
- ARRIVAL -> performance -> exact handoff -> ambient;
- DEPARTURE/removal;
- reconnect/offline restoration;
- duplicate suppression and stale-source fail-closed;
- reduced motion;
- canonical loadout rendering;
- phone `/check-in` remains simple;
- 16:9 TV with mixed population.

Composed F5 must prove check-in -> arrival -> ambient -> reconnect -> checkout -> departure -> absent-after-refresh, plus unauthorized cross-Staff read and simultaneous learner+Staff sources for the same Self.

## Validation commands
Core: run focused unit/service suites first, then as required `npm run typecheck`, `npm run lint`, migration portability, greenfield migration verification, module-boundary verification, `npm run verify:feature-contracts`, full `npm run verify`, and `git diff --check`.

Team: run focused tests, `npm run typecheck`, `npm run lint`, full tests, production build, `git diff --check`, plus Playwright for mobile TOS and 16:9 TV reconnect/reduced-motion/mixed population. Report only commands actually executed.

## Rollout and rollback safety
Engineering authorizes no staging or production action. Schema changes are additive so packet rollback can remove new consumers without destructive historical data reversal. TV/BO changes remain presentation consumers. Production migration/release authority belongs to Production Train only.

## Implementation stop conditions
Stop and report rather than invent authority if:
- current main lacks canonical governance/readiness for PNR-SELF;
- another fresh Project owns active CARE;
- implementation would require Staff-specific identity/visit/Ward/TV truth;
- Person linkage would require heuristic identity matching;
- a packet requires stale WARD authority to be copied or bypassed;
- migration numbering collides with queued canonical dependencies;
- production/shared mutation would be required.

## Definition of Done
PNR-SELF is complete only when one Person = one Pinoria Self is proven across learner/Staff roles; Staff check-in/out remains WFM-TIME authoritative; exactly one canonical arrival/departure is persisted; TV consumes unified projection and reconnects correctly; historical corrections do not replay scenes; learner flow remains green; mixed population is validated without N+1 degradation; composed E2E is green; exact candidate SHAs are recorded; and each packet stops at `DEV_HANDOFF_READY / PRE-INDEPENDENT-AUDIT` with production impact `NONE`.

## Independent audit
Engineering does not perform the final authoritative PRE-MAIN audit in this handoff. After immutable candidates and local/CI evidence are ready, hand exact SHA/base/dependencies/files/schema/auth/validation/regression/debt evidence to Merge Tower. Merge Tower owns freshness, final reconcile and independent audit. Do not instruct it to merge. Production Train separately owns release.
