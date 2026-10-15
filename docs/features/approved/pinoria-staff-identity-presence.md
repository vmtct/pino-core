---
title: Staff Pinoria Identity & Presence
feature_id: pinoria-staff-identity-presence
feature_kind: INTEGRATION_SLICE
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
surfaces: pino-core, pino-team-os
---

# Staff Pinoria Identity & Presence

## Scope classification
`PNR-SELF` is the bounded integration slice that makes Staff participate in the same canonical Pinoria identity and House-presence model as every other Person. It does not create a Staff-specific Pinoria domain.

## Intent
A Staff member who successfully starts a canonical Workforce shift appears in the shared Pinoria House as their own continuous Pinoria Self. Checkout produces departure and removes the actor when no canonical presence source remains.

Canonical business rule:

`One Person -> One continuous Pinoria Self across learner/staff/domain roles.`

Presence lineage remains domain-owned:
- learner physical presence -> `StudentVisit`;
- Staff work presence -> `TimekeepingSession`.

Pinoria TV consumes canonical Pinoria projection only. It must not query or infer presence from Workforce persistence.

## Domain Rules
1. Do not introduce `StaffPinoriaProfile` or any Staff-only identity authority.
2. Staff resolution is `StaffMember -> Person -> PinoriaSelf`; StudentProfile is not an umbrella identity adapter.
3. A Person who previously participated as a learner and later becomes Staff reuses the exact existing Pinoria Self.
4. One Person has at most one active canonical Pinoria Self. Repeated and concurrent first resolution converge to the same Self.
5. `TimekeepingSession` remains the sole Staff physical/work-presence source of truth. No `StaffVisit` equivalent is created.
6. A successful canonical check-in persists exactly one Staff ARRIVAL with `TIMEKEEPING_SESSION` source lineage. Checkout persists exactly one DEPARTURE.
7. Login, opening TOS, viewing `/check-in`, availability, assignment creation, failed check-in, historical correction, and background Workforce synchronization do not produce Pinoria scenes.
8. Historical accounting corrections never replay ARRIVAL or DEPARTURE.
9. Snapshot is authoritative for current presence; cursor events drive transitions after the snapshot high-water mark.
10. TV actor identity is based on canonical Pinoria Self plus source lineage, not StudentProfile alone.
11. For one `centerId + pinoriaSelfId`, render at most one ambient actor. Multiple active legitimate source lineages aggregate under that actor; only `0 -> 1` sources produces ARRIVAL and only `1 -> 0` produces DEPARTURE/removal.
12. Staff uses canonical Pinoria character and Ward loadout. No Staff-specific Ward persistence exists.
13. Learner deterministic 1-of-3 Ward session choice is not automatically applied to Staff.
14. Team OS is presentation/orchestration only and persists no identity, presence, or Ward authority.

## UX Implications
### TOS
Existing `Ca làm -> Check-in/out` remains canonical. Staff performs no extra Pinoria action to begin a shift. After successful check-in the UI may show a bounded confirmation such as `Pinoria của bạn đã vào Nhà`; this is presentation only and never waits for TV acknowledgement.

### Pinoria TV
Staff reuses the governed learner arrival architecture: `ARRIVAL -> hero performance -> exact handoff -> ambient -> DEPARTURE`. Staff may have a subtle STAFF marker, role/name subtitle, or distinct copy, but no separate Staff scene engine, map, mock identity, or hard-coded character.

### BO
Use existing `BO -> Workforce -> Staff` detail and add a read-only `Pinoria` section first. Do not create a new top-level BO destination. It may display canonical character/loadout, OFF_HOUSE/PRESENT, open TimekeepingSession reference/check-in time, and bounded readiness when already canonical.

## Platform Foundations Review
### F1. Domain Authority and Canonical Identity
Shared Platform owns neutral Person identity and the one-Person/one-Pinoria-Self invariant established by ADR 0037. Pinoria owns Self/character/loadout/presence projection. Workforce owns StaffMember and TimekeepingSession. Participation owns StudentVisit. Access owns authenticated principal and authorization. Team owns no canonical truth.

Current learner-anchored `pinoria_characters.student_profile_id` is compatibility state. F0 is authorized to introduce the smallest additive Person/PinoriaSelf substrate and compatibility bridge necessary to realize ADR 0037; do not destructively rewrite historical identity in the first migration.

Identity linking must be explicit canonical evidence. Display name, email, phone, or other mutable labels must never silently merge a Staff member with a learner Person.

### F2. Access Control, Actor Context, and Trust Zone
Staff self-read resolves only the authenticated Staff member. Manager BO read follows existing workforce/staff Center and scope semantics. No global cross-Staff Pinoria browsing is introduced implicitly.

TV remains presentation-only and receives display-safe projection only: display name, actor type, character/loadout, source-safe presence state. Payroll, salary, private contacts, banking, identity documents, IP evidence, assignment-sensitive metadata, and full Workforce audit remain excluded.

All protected Team calls use private Core contracts and existing Access authorization; browser-provided PinoriaSelf IDs never establish authority.

### F3. Lifecycle and Time
Staff presence starts only when WFM-TIME successfully opens a `TimekeepingSession` and ends only when canonical checkout closes it. UTC instants remain canonical event time; Center context is inherited from the source session. Snapshot derives active Staff from open TimekeepingSession plus a resolvable Pinoria Self, not recent event history.

### F4. Mutation Safety, Idempotency, and Concurrency
Check-in/out state, audit, Pinoria source event, projection-stream marker/event, and replay receipt must be transactionally consistent using existing D1 atomic patterns. Durable uniqueness is equivalent to `(source_type, source_id, event_type)`.

Retry after commit returns the canonical result without duplicate TimekeepingSession, event, or actor. Concurrent first Self resolution converges via DB uniqueness. Event consumers and TV tolerate duplicate delivery and reconnect from snapshot. No committed OPEN TimekeepingSession may silently lose its canonical Staff ARRIVAL.

### F5. Audit and Change Provenance
First Pinoria Self creation uses existing Pinoria identity audit conventions. Workforce check-in/out keeps its existing audit semantics. Presence evidence records bounded source type/id, actor type, pinoriaSelfId, event type, request/idempotency identity and cursor where useful. Pure reads need no noisy new audit unless existing doctrine requires it.

### F6. Policy, Configuration, and Decision Ownership
`One Person -> one Pinoria Self`, source-lineage mapping, no fake correction scenes, and one ambient actor per Center+Self are `INVARIANT`. Staff marker/copy/timing is presentation configuration. Assignment eligibility and timekeeping decisions remain WFM-TIME authority. No new Founder policy is created.

### F7. Errors, Observability, and Operational Failure
Prefer existing domain errors; add stable Pinoria-specific reasons only when needed, such as unresolvable Self, invalid source, source collision, or actor missing. Never expose raw SQL constraints to Team. Logs/metrics may include bounded IDs and event/cursor state but no sensitive Staff fields.

TV offline does not block check-in. Server restart, duplicate consumer delivery, missed live event, and reconnect must converge through snapshot + monotonic cursor.

## Canonical presence projection
Exact DTO layout may evolve, but semantics must cover:
- `actorType: LEARNER | STAFF`;
- `pinoriaSelfId`;
- `sourceType: STUDENT_VISIT | TIMEKEEPING_SESSION`;
- `sourceId`;
- `centerId`;
- display-safe name;
- canonical character;
- canonical Ward loadout when available;
- arrival instant;
- optional role-specific lineage (`studentProfileId` or `staffMemberId`).

Legacy learner consumers remain backward-compatible during additive migration.

## Delivery packets
- `PNR-SELF/F0-STAFF-IDENTITY` — Core Person/PinoriaSelf resolution and continuity.
- `PNR-SELF/F2-WFM-TIME-PRESENCE-BRIDGE` — Core atomic Timekeeping -> Pinoria presence and unified snapshot/events.
- `PNR-SELF/F3-TV-UNIFIED-ACTOR` — Team unified learner/Staff TV runtime.
- `PNR-SELF/F1-BO-STAFF-PINORIA` — bounded BO read surface after core path is proven.
- `PNR-SELF/F4-STAFF-WARDROBE` — canonical Staff Ward ownership/loadout only after required PNR-WARD authority is canonical.
- `PNR-SELF/F5-COMPOSED-E2E` — mandatory closure of the composed lifecycle.

Implementation order is F0 -> F2 -> F3 -> F1 -> F4 -> F5. F1 may follow in parallel after the required Core read plane exists. F4 must not block F0/F2/F3.

## Acceptance Criteria
1. Staff-only Person resolves or creates one canonical Pinoria Self.
2. Former learner becoming Staff reuses the exact pre-existing Pinoria Self.
3. Concurrent Self resolution creates no duplicate Self.
4. Successful assignment-valid check-in opens one TimekeepingSession and persists exactly one Staff ARRIVAL with exact source lineage.
5. Failed check-in persists neither TimekeepingSession nor ARRIVAL.
6. Check-in retry/concurrency creates one canonical session/presence transition.
7. TV plays Staff arrival, exact canonical character/loadout and handoff, then maintains one ambient actor.
8. TV starting after check-in restores Staff from snapshot without replay dependency.
9. Checkout persists exactly one DEPARTURE; retry does not duplicate it.
10. Historical time correction produces no new Pinoria transition.
11. Learner arrival/departure, reconnect, Ward rendering, WFM-TIME and WFM-DUTY regressions remain green.
12. A simultaneous learner+Staff presence for the same Center+Self renders one actor and only removes it after all active sources close.
13. Unauthorized cross-Staff read fails closed.
14. Mixed population validation covers at least 30 learners + 10 Staff or the current canonical realistic maximum without N+1 polling behavior or obvious degradation.
15. Composed Core+Team E2E covers check-in -> arrival -> ambient -> reconnect -> checkout -> departure -> absent-after-refresh.

## Non-goals
No payroll, scheduling redesign, shift registration, unscheduled exception implementation, learner Ward 1-of-3 redesign, new Pinoria economy, Staff companion progression, Wish/gacha, Staff achievements, Founder UI, production release, or TV device-principal redesign unless strictly required by an independently approved prerequisite.

## Technical Readiness
Ready for implementation after this governance packet is canonical. Runtime implementation must start from fresh current-main worktrees, follow the current Jira Job + applicable Directives, verify live ownership/current-main facts, reuse existing atomic House and WFM-TIME conventions, use additive migrations, and stop at `DEV_HANDOFF_READY / PRE-INDEPENDENT-AUDIT` with exact SHA evidence. Merge/release remain separate authorities.

## Related
- ADR 0037 — umbrella canonical ownership / one Person, one Pinoria Self.
- `PNR-HOUSE` — canonical House snapshot/event projection and learner presence lineage.
- `PNR-HOUSE-VIS` — governed TV presentation runtime.
- `WFM-TIME` — canonical Staff TimekeepingSession lifecycle.
- `PNR-WARD` — canonical wardrobe/catalog/loadout authority.
- `PLT-ACCESS` — Staff/Manager/TV trust and authorization boundaries.

## Registry update requirement
Register as feature code `PNR-SELF`, feature id `pinoria-staff-identity-presence`, Project `PRJ-PNR`, surfaces `pino-core` + `pino-team-os`, and handoff `pinoria-staff-identity-presence-runtime-handoff-v1.md`.
