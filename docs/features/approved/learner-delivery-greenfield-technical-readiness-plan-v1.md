---
title: Learner Delivery Greenfield Technical Readiness Plan v1
document_type: TECHNICAL_READINESS_PLAN
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Shared technical contract subordinate to ADRs 0029 and 0030 and the five approved parent feature specs
related_adrs: docs/adr/0029-learner-delivery-greenfield-ontology.md, docs/adr/0030-piano-member-content-and-delivery-topology.md
---

# Learner Delivery Greenfield Technical Readiness Plan v1

## Purpose and architecture

This plan is the shared implementation authority for the five learner, delivery, Open Studio, and member-content handoffs. It closes cross-module decisions once so runtime slices do not invent conflicting persistence or transaction rules.

PINO Core remains one modular monolith and one D1 database per environment. Cross-module coordination uses application contracts and finite D1 `batch()` writes. No microservices, second database, CQRS, workflow engine, generic rules engine, generic recommendation engine, Durable Objects, queue, distributed transaction, or interactive transaction callback is authorized.

## Persistence ownership matrix

| Owner | Canonical persistence | Referenced owners |
| --- | --- | --- |
| Identity / Membership | `student_profiles`, `guardian_relationships`, `house_memberships` | canonical Parent User from member authentication; Attendance/Registration provenance |
| Commercial | `subscriptions`, `subscription_pauses`, `service_unit_movements`, `enrollments`, `specialty_entitlements` | Student, Path, Running Class, Session, Policy |
| Catalog | `path_programs`, `specialty_families`, `specialty_modules`, `specialty_prerequisites`, `syllabi` and bounded Syllabus-Specialty linkage | Media assets; Piano repertoire when applicable |
| Delivery | `learning_spaces`, `running_classes`, effective Running Class versions if separated, `running_class_blocks`, `calendar_exclusions`, dated overrides, `sessions` | Center, Path, Operating Cycle, Policy; Enrollment/Booking through contracts |
| Participation | `registrations`, `bookings`, `session_participations`, `attendances`, `student_visits`, `classroom_diaries`, Session Learning Owner relation | Student/Guardian, Session, commercial settlement, capacity, StaffMember, Policy |
| Open Studio | `open_studio_listings`, `open_studio_passes`, append-only Pass claims/settlements or equivalently historical bounded rows | Session, Syllabus, Registration/Booking, House Membership, Specialty, Policy |
| Member Content / Piano | `premium_access_grants`, `piano_progression_profiles`, `piano_progression_milestones`, `piano_repertoire_items`, `piano_repertoire_milestone_specs`, `student_repertoire_progress`, `piano_milestone_achievements`, `syllabus_practice_pages`, `member_content_preview_assignments` | Student, Path, Syllabus, Specialty, Media, Session, Diary, StaffMember, Policy |
| Platform preserved | `audit_events`, `legacy_id_mappings`, generic `command_receipts`, Access Control, Workforce, Policy Center, Center, Operating Cycle, Media | Never learner-domain-owned |

Modules never import another module's D1 adapter or query its tables as a convenience. Orchestrators resolve typed owning-module contracts before composing one finite batch of statements.

## Cross-module contracts

- Identity: resolve/create Student and Guardian relationship from one qualifying Registration Attendance; preserve DOB precision.
- Parent contact normalized identity has at most one active owner; retired identifier rows remain durable history and do not block a new active ownership row or satisfy current identity lookup.
- Catalog: resolve Path, Syllabus, Specialty Family/Module/prerequisites, and unique Piano/direct Specialty linkage.
- Occurrence Resolver: resolve `RunningClassId + localDate + effective recurrence/calendar versions` into a deterministic projection and materialization input.
- Capacity: evaluate interval occupancy across one Learning Space and return `AVAILABLE | ABOVE_OPTIMAL | HARD_BLOCKED`; only the last denies.
- Commercial: derive available Service Units, placement state, Pause, renewal lineage, and occurrence settlement.
- Participation: resolve one bounded basis and commercial/capacity effects for Student/Registration plus Session.
- Open Studio: resolve listing eligibility and Pass claim without becoming Booking, Registration, or capacity owner.
- Member Content: return access state, capabilities, reasons, and machine action without exposing paid media or mutating learning truth.
- Workforce: resolve canonical StaffMember and Learning Owner context; Bridge metadata may explain intentional overlap but grants no Workforce authority.
- Policy Center: stores typed version history; each owning domain validates and interprets its payload.

## Exact permission contract proposed for later registry implementation

Existing keys reused unchanged:

| Key | Surface | Scopes | Use |
| --- | --- | --- | --- |
| `session.attendance.submit` | TOS | all v1 scopes | submit or reasoned-correct Attendance in authorized Session context |
| `session.evidence.submit` | TOS | all v1 scopes | submit or reasoned-correct Diary/evidence in authorized Session context |
| `student.profile.view` | BOTH | all v1 scopes | bounded learner context reads |

Minimum new keys:

| Key | Surface | Scopes | Context/use |
| --- | --- | --- | --- |
| `catalog.learning.manage` | BO | GLOBAL, CENTER, PATH | manage Path/Specialty/Syllabus/Piano catalog; target Path must match scope |
| `delivery.schedule.manage` | BO | GLOBAL, CENTER, PATH, RUNNING_CLASS | manage Learning Space, Running Class, blocks, exclusions, materialization and dated Session decisions |
| `membership.subscription.view` | BO | GLOBAL, CENTER, PATH, RUNNING_CLASS | read authorized commercial/placement state |
| `membership.subscription.manage` | BO | GLOBAL, CENTER, PATH, RUNNING_CLASS | activate/change/pause/grant/place/transfer within target context; reason required for corrections/grants |
| `session.roster.view` | BOTH | GLOBAL, CENTER, PATH, RUNNING_CLASS | read bounded expected/resolved roster in operational or management context |
| `session.participation.manage` | BOTH | GLOBAL, CENTER, PATH, RUNNING_CLASS | decide Registration/Booking/Participation and authorized exceptions; does not grant Attendance authority |
| `student.arrival.manage` | TOS | GLOBAL, CENTER, PATH, RUNNING_CLASS | check in/out and reasoned Visit correction in target Center context |
| `open_studio.manage` | BOTH | GLOBAL, CENTER, PATH, RUNNING_CLASS | manage listings/Pass operational decisions and bounded Open Studio exceptions |
| `learning.policy.manage` | BO | GLOBAL | manage the typed learner/delivery/content Policy streams below through Policy Center |
| `student.content_preview.manage` | BOTH | GLOBAL, CENTER, PATH, RUNNING_CLASS | assign/replace/convert one learner preview in authorized Student/Path context |

All deny by default. BO entry additionally requires `team.bo.access`; TOS entry remains derived. Parent/member authorization uses authenticated Parent principal, active Guardian relationship, and domain entitlement—not Staff permissions.

## Exact Policy streams proposed

All streams use Policy Center version/effective-time history. V1 targets are `GLOBAL` or `CENTER`; Path-specific inputs are request context, not a reason to add PATH targeting.

| Stream | Target | Typed payload |
| --- | --- | --- |
| `delivery.materialization.v1` | GLOBAL or CENTER | `{ horizonDays: integer 1..180 }` |
| `delivery.future_reservation.v1` | GLOBAL or CENTER | `{ maxDaysAhead: integer 0..365 }` |
| `membership.renewal_grace.v1` | GLOBAL or CENTER | `{ maxOccurrences: integer 0..52, maxCalendarDays: integer 0..365 }`; both zero disables grace |
| `open_studio.monthly_path_pass.v1` | GLOBAL or CENTER | `{ quantityPerPath: integer 0..12, periodKind: "CALENDAR_MONTH", carryForwardPeriods: integer 0..12, allowedParticipantModes: ("OWNER" | "SIBLING")[], allowedExperienceTypes: ("KHAM_PHA" | "CAO_CAP" | "CHUYEN_DE")[] }` |
| `open_studio.bring_a_friend.v1` | GLOBAL or CENTER | `{ enabled: boolean, allowedExperienceTypes: ("KHAM_PHA" | "CAO_CAP" | "CHUYEN_DE")[], cadence: "MONTHLY", quantityPerPeriod: integer 0..12 when disabled or 1..12 when enabled, validityMode: "CALENDAR_PERIOD", carryUnused: false }` |
| `open_studio.public_acquisition.v1` | GLOBAL or CENTER | `{ enabled: boolean, allowedExperienceTypes: ("KHAM_PHA" | "CAO_CAP" | "CHUYEN_DE")[], maxActiveRegistrationsPerContact: integer 1..20, maxActiveRegistrationsPerSession: integer 1..200, activeWindowDays: integer 1..90 }` |
| `open_studio.cancellation.v1` | GLOBAL or CENTER | `{ passReleaseCutoffMinutesBeforeStart: integer 0..10080 }` |
| `piano.practice_access.v1` | GLOBAL or CENTER | `{ freeBaseline: { KHOI_HANH: CapabilityRule, HANH_TRINH: CapabilityRule, CHUYEN_DE: CapabilityRule }, targetedPreview: CapabilityRule }`, where `CapabilityRule` maps `VIEW_LIBRARY_CARD | OPEN_VIEWER | PAGE_1 | LATER_PAGES | RIGHT_HAND_GUIDANCE | LEFT_HAND_GUIDANCE` to `ALLOW | LOCK | HIDE` |

Default `piano.practice_access.v1`: KHOI_HANH allows library/viewer/page 1/later pages/right-hand and locks left-hand; HANH_TRINH and CHUYEN_DE allow discoverable library and lock practice capabilities absent another entitlement; targeted preview allows library/viewer/page 1/right-hand and locks later pages/left-hand. Owning domains reject unknown fields/enums and ambiguous target composition.

## Atomic command boundaries

Each retriable write uses canonical actor/context, a caller-supplied idempotency key where external retry is possible, normalized payload hash, expected revision where mutable state is versioned, domain statements, required audit, and generic command receipt in one D1 batch.

Required finite atomic boundaries:

1. Subscription activation + one `PURCHASED` movement.
2. Upgrade/downgrade: supersede predecessor + create successor + `CARRY_IN` + `PURCHASED` + effective placement cutover.
3. Enrollment placement and capacity acquisition.
4. Schedule Transfer: acquire/create destination before ending source.
5. Session materialization with unique Running Class/local date identity.
6. Discretionary Booking + access decision + dated capacity hold.
7. Public Registration + access/capacity reservation.
8. Pass claim + Booking/Registration + capacity.
9. Cancellation + capacity/Pass release.
10. Attendance settlement + Participation + Service Unit/Pass settlement + Diary obligation.
11. First qualifying `HOUSE_PATH` Registration Attendance + Parent/Student/Guardian resolution + House Membership + Visit/Diary obligation. Separately approved non-House discovery promotion must follow its owning Participation contract and may not infer House Membership/Diary from this step.
12. Session cancellation/interruption + capacity/settlement reconciliation instructions.
13. Piano milestone achievement or authorized void correction.
14. Preview replacement or conversion.
15. Specialty Entitlement grant/revoke.

## Idempotency and one-time invariants

- Generic authority is `UNIQUE(command_scope, idempotency_key_hash)` plus stored normalized request/result evidence.
- Remove/replace the legacy `command_receipt_registration_state` trigger during Slice A because it reads `lead_public_registrations`.
- Do not preserve generic `UNIQUE(command_scope, subject_id)` where it blocks legitimate repeat commands. Domain one-time facts use their own constraints.
- Domain uniqueness includes House Membership per Student/source Attendance, movement source identities, Enrollment lineage, Session per Running Class/local date, Attendance per Student/Session, one open Visit per Student/Center, one active preview per Student/Path, progression per Student/repertoire, milestone achievement identity, monthly Pass issue/claim identity, and Pass settlement identity.
- Same idempotency key + same normalized request returns the recorded result; same key + different request returns a conflict. A failed batch leaves no receipt or partial domain state.

## Structured errors

Use the existing `DomainError`/`ErrorCode` framework. Minimum new codes:

- `MEMBERSHIP_SUBSCRIPTION_INVALID_STATE`, `MEMBERSHIP_SUBSCRIPTION_UNITS_EXHAUSTED`, `MEMBERSHIP_SUBSCRIPTION_PLACEMENT_PENDING`, `MEMBERSHIP_ENROLLMENT_COMMITMENT_EXCEEDED`, `MEMBERSHIP_RENEWAL_GRACE_EXHAUSTED`
- `DELIVERY_HARD_CAPACITY_BLOCKED`, `DELIVERY_SCHEDULE_CONFLICT`, `DELIVERY_CALENDAR_EXCLUDED`, `SESSION_INVALID_STATE`, `SESSION_MATERIALIZATION_CONFLICT`
- `PARTICIPATION_INVALID_BASIS`, `PARTICIPATION_DUPLICATE`, `ATTENDANCE_DUPLICATE`, `VISIT_ALREADY_OPEN`
- `OPEN_STUDIO_PASS_UNAVAILABLE`, `OPEN_STUDIO_PASS_EXPIRED`, `OPEN_STUDIO_INELIGIBLE`, `OPEN_STUDIO_CLAIM_CONFLICT`
- `MEMBER_CONTENT_ACCESS_DENIED`, `MEMBER_CONTENT_PREVIEW_CONFLICT`, `PIANO_MILESTONE_SEQUENCE_INVALID`

Reuse existing generic authentication, authorization, validation, not-found, stale-revision, idempotency-conflict, and dependency failures. `ABOVE_OPTIMAL` is successful result metadata, never an error.

## Greenfield destructive rebase strategy

Runtime Slice A must first inspect the exact target D1 environment because Development is behind Production. It must not assume schema/data equality. The approved migration then:

1. verifies preserved platform tables/triggers and exact disposable-table inventory;
2. explicitly drops/replaces immutable learner-table delete triggers and `command_receipt_registration_state` in controlled migration order;
3. removes disposable learner/delivery/Open Studio rows/tables with no semantic backfill;
4. creates the target schema, constraints, indexes, and typed permission definitions;
5. preserves `audit_events` as opaque history, `legacy_id_mappings` infrastructure, generic command receipts, Access Control, Workforce, Policy Center, Center, Operating Cycle, Media, canonical IDs, and platform foundations;
6. seeds only approved catalog/policy/bootstrap data through separately reviewed deterministic inputs;
7. verifies no preserved foreign-key or trigger dependency points at retired tables.

On the exact migration-0016 baseline, the runtime migration must explicitly drop before deleting/rebuilding the affected disposable tables, then replace only when the new target invariant requires it:

| Trigger | Current table | Required handling |
| --- | --- | --- |
| `identity_promotions_immutable_delete` | `identity_promotions` | drop before disposable identity-promotion reset; do not recreate the legacy promotion table |
| `student_trials_immutable_delete` | `student_trials` | drop before reset; do not recreate Trial persistence |
| `attendance_immutable_delete` | `attendance_records` | drop before reset; replace with target Attendance correction/history invariants rather than legacy immutability semantics |
| `booking_access_decisions_immutable_delete` | `booking_access_decisions` | drop before reset; do not recreate the legacy access-decision table |
| `command_receipt_registration_state` | `command_receipts` reading `lead_public_registrations` | drop before retiring the legacy Registration table; generic receipt infrastructure remains |

Preserved immutable triggers—including `audit_events_immutable_delete`, `legacy_id_mappings_immutable_delete`, Access Control, Workforce, Policy Center, and permission-registry revision triggers—must not be disabled or dropped by this rebase.

No runtime handoff itself authorizes remote migration, D1 mutation, deployment, or production cutover.

## Rollout, recovery, and test gates

Each slice requires fresh-database migration tests, exact source/target schema assertions, destructive-boundary tests against representative production/dev schema shapes, constraint/concurrency/idempotency tests, module-boundary verification, permission deny tests, Policy version-resolution tests, and full repository verification.

Recovery verification must prove preserved row counts/identities and opaque history, clean foreign-key/integrity checks, deterministic command-receipt behavior, target catalog/bootstrap counts, no legacy learner runtime reads, and safe failure before traffic switching. Rollback before production is branch/database restoration. After destructive production cutover, rollback requires a pre-cutover D1 backup/restore plan; reverse semantic migration is not promised.

## Runtime slice order

- **Slice A:** greenfield reset; catalog/Specialty; Learning Space; Running Class topology; Calendar; Session; capacity.
- **Slice B:** House Membership; Subscription; Service Units; Enrollment; Pause; renewal/upgrade/downgrade/Grace; Specialty Entitlement.
- **Slice C:** Registration; Booking; Participation; Attendance; Visit; Diary.
- **Slice D:** Piano repertoire/profiles/milestones/progress; Practice Pages; Member Content Access; temporary Premium grant; staff-curated preview.
- **Slice E:** Open Studio Listing/Pass; public acquisition; Bring-a-Friend; sibling participation.
- **Slice F:** Piner and TOS/BO consumer surfaces.

Slices are separately reviewable runtime tasks. Later slices may depend on locally integrated earlier contracts; they must not be collapsed into one giant implementation.

## Deferred, non-blocking work

- automated Piano recommendation/selection;
- detailed Specialty delivery/accounting units beyond the entitlement fact;
- time-only Subscription Extension;
- exact non-digital benefits of a 14-day Experience grant;
- future Workforce Qualification runtime;
- Piner visual implementation.

These do not prevent implementing the exact bounded V1 contracts above.
