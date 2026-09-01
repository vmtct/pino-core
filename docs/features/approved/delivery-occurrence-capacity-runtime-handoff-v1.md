---
title: Delivery Occurrence Capacity Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: delivery-occurrence-capacity
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Delivery Calendar Occurrence and Capacity feature
parent_spec: docs/features/approved/delivery-occurrence-capacity.md
---

# Delivery Occurrence Capacity Runtime Handoff v1

## Purpose

Authorize Slice A greenfield reset plus bounded Catalog/Specialty, Learning Space, one-window Running Class topology, calendar/occurrence resolution, Session materialization, and interval capacity foundation.

## Scope

Implement `specialty_families/modules/prerequisites`, Syllabus linkage integrity, Learning Space, Running Class/block topology, Calendar Exclusion/dated override, deterministic Projected Occurrence, materialized Session, and recurring/dated capacity contracts. Execute no remote reset without separate approval.

## Non-goals

No commercial Subscription/Enrollment mutation beyond capacity input contracts, participation/Attendance/Open Studio/content runtime, generic resource/scheduling/rules engine, multi-weekday class, projected-occurrence table by default, Workforce redesign, UI, deployment, or production migration authorization.

## Dependencies and prerequisites

Consume implemented Center Identity/timezone, Operating Cycle, Policy Center kernel, Access Control, Media references, and canonical IDs/audit/errors. The destructive migration requires a fresh exact production/dev schema audit immediately before execution because environments differ.

## Module and ownership boundary

Catalog owns Specialty/Syllabus semantics; Delivery owns space/class/block/calendar/override/occurrence/Session/capacity. Center owns Center/timezone, Operating Cycle owns TermWeek, Workforce owns staff/shift facts, commercial owns Enrollment. Cross-module ports only.

## Canonical model and contracts

Persistence fields/constraints follow ADR 0030 and shared matrix. Running Class has one Center/Path/Learning Space/weekday/window/topology, optional default participation minutes, capacities, status/version. Learning Space code is unique per Center. Blocks are valid offsets within the class window; shared Bridge keys provide metadata only.

Occurrence resolver input: Running Class ID, local date/range, as-of effective instant, requested resolver version, and optional authorized dated override context. Output includes stable occurrence key `(runningClassId, localDate)`, local/UTC interval, recurrence/class version, timezone, exclusion outcome/reason, Operating Cycle context, topology/blocks/space/capacities, effective overrides, and provenance version hashes.

Commands: manage catalog/Specialty; create/revise/retire Learning Space/Running Class; replace blocks; publish/revise exclusion; create/reconcile override; materialize Session; cancel/interrupt/recover Session. Queries: project occurrences; resolve capacity for an interval/candidate; list future roster context; list materialization gaps; get Session/history.

Session persistence includes Running Class/local date uniqueness, scheduled UTC/local snapshots, nullable primary Syllabus, class/resolver/calendar provenance, capacities/override, lifecycle/revision, replacement lineage, and lifecycle timestamps/reasons.

### Calendar Exclusion v1 persistence contract

`calendar_exclusions` represents a bounded whole-local-date range in the referenced Center's canonical local calendar. It is not a UTC instant range, recurring rule, or partial-day closure primitive.

The canonical fields are:

- `id`
- `center_id`
- `scope_type`: `HOUSE | PATH | RUNNING_CLASS`
- `path_program_id` nullable
- `running_class_id` nullable
- `starts_on_local_date`
- `ends_before_local_date`
- `reason`: `PUBLIC_HOLIDAY | HOUSE_CLOSURE | MAINTENANCE | STAFF_EVENT | ACADEMIC_BREAK | OTHER`
- `reason_detail` nullable except that it is required when `reason = OTHER`
- `status`: `ACTIVE | ARCHIVED`
- `version`
- `created_by_user_id`
- `created_at`
- `archived_by_user_id` nullable
- `archived_at` nullable
- `archive_reason` nullable

`starts_on_local_date` and `ends_before_local_date` are both required canonical local DATE values stored in SQLite/D1 ISO `YYYY-MM-DD` form. Their range is exactly half-open, `[starts_on_local_date, ends_before_local_date)`, and must satisfy `starts_on_local_date < ends_before_local_date`. A one-day exclusion starting `2026-09-02` therefore has `ends_before_local_date = 2026-09-03`; an inclusive closure from `2026-09-02` through `2026-09-04` has `ends_before_local_date = 2026-09-05`.

Scope shape is exact:

- `HOUSE`: `center_id` required; `path_program_id` and `running_class_id` null.
- `PATH`: `center_id` and `path_program_id` required; `running_class_id` null. The Path must exist. The Center/Path pair is valid without an existing Running Class.
- `RUNNING_CLASS`: `center_id` and `running_class_id` required; `path_program_id` null. The Running Class must exist and its actual `center_id` must equal the exclusion `center_id`; Path is derived from the Running Class and is not duplicated.

For projected local date `D`, an `ACTIVE` exclusion matches when `starts_on_local_date <= D AND D < ends_before_local_date` and its scope applies. `HOUSE`, `PATH`, and `RUNNING_CLASS` scopes are additive: any match excludes the entire normal recurring occurrence. Overlapping exclusions are allowed, there is no specificity override or include rule, and a narrower scope cannot re-enable a broader exclusion. A flexible-studio exclusion suppresses the entire Studio Window; Calendar Exclusion v1 cannot express a partial-day closure.

Structural truth is not silently rewritten. An ordinary correction to scope, date range, or reason archives the old exclusion and creates a new active exclusion. Archived exclusions cannot be reactivated through ordinary commands, no hard-delete business operation exists, and archive uses optimistic versioning. Publishing, correction, and archive retain their actor, timestamp, reason, and audit provenance.

If a matching exclusion is introduced after a Session has already materialized, the Session is not deleted, its lifecycle and recurring identity are not changed automatically, and its historical snapshots are not rewritten. The resolver may report the new exclusion, but the existing Session requires a later explicit operational reconciliation or cancellation.

## Bounded consumer extension for TPP-OS

The separately approved `TPP-OS` F0 handoff may extend Delivery's existing Session persistence/service with the parent-spec `OPEN_STUDIO_DISCOVERY` compatibility mode. That extension remains `PLT-DELIVERY` authority. It may make `path_program_id` nullable only behind the explicit mode check, add the exact shared `learning_syllabus_version_id` reference, and add owner service methods needed to create/read a non-recurring discovery Session. TPP-OS/Open Studio code must not insert or update `sessions` directly.

The owner command is exactly a bounded `createOpenStudioDiscoverySession` (name may follow repository convention without changing semantics) with: replay/idempotency evidence, actor/context, `centerId`, `learningSpaceId`, `localDate`, local start/end, `learningSyllabusVersionId`, `optimalConcurrentCapacity`, and `hardConcurrentCapacity`. It accepts no Path ID, Running Class ID, legacy Syllabus ID, Subscription/Enrollment ID, Toppi Enrollment ID, or caller-selected context kind. Core resolves active Center/timezone, converts local times through the existing Delivery time abstraction, requires the Learning Space to belong to the Center, resolves the exact `learning_syllabus_versions` row through the catalog owner contract, requires `PUBLISHED`, and for the TPP-OS use case requires `TOPPI_PROGRAM` with a valid TPP-ENR ProgramCode.

The command always persists `session_context_kind=OPEN_STUDIO_DISCOVERY`, `path_program_id=NULL`, `running_class_id=NULL`, `primary_syllabus_id=NULL`, the exact `learning_syllabus_version_id`, `SCHEDULED` lifecycle, and the supplied positive capacity snapshot with `hard >= optimal`. It uses the existing `delivery.schedule.manage` permission with canonical CENTER scope, one command receipt/idempotency fingerprint, and required Delivery audit in the same finite transaction as Session creation. Same key+payload replays; changed payload conflicts.

The persistence contract is a rebuild-compatible extension of the existing `sessions` table: `session_context_kind TEXT NOT NULL DEFAULT 'HOUSE_PATH' CHECK (...)` and `learning_syllabus_version_id TEXT REFERENCES learning_syllabus_versions(id) ON DELETE RESTRICT`. Rebuild validation must prove all pre-existing rows copy as `HOUSE_PATH` with unchanged IDs and all existing referencing foreign keys remain valid. Discovery rows are admitted only by the explicit mode CHECK; no trigger or default may infer discovery mode from a null Path.

All existing Session rows and behavior remain `HOUSE_PATH`; no House consumer cutover is implied. A discovery Session may not be reused as a TPP-ENR paid-learning `ToppiSession`.

## Persistence and migration

The Slice A migration implements the reviewed greenfield destructive sequence in the shared plan. Prerequisite rows enforce `MODULE` xor `FAMILY_LEVEL` shape and AND semantics. Syllabus has one non-contradictory Specialty resolution path. Running Class effective changes preserve materialized Session history. Exclusions implement the exact Calendar Exclusion v1 persistence, scope, half-open local-date, and archive contracts above. Do not persist projections absent measured need and later approval.

## Access and trust boundary

- Public/member projections expose only intentionally public opportunity/time/fit/availability.
- Staff schedule mutations require BO entry plus `delivery.schedule.manage` with canonical scope/context.
- Roster reads require `session.roster.view`; learner detail separately requires `student.profile.view`.
- Policy writes require BO entry plus `learning.policy.manage @ GLOBAL`.
- Bridge/shared-space context never grants staff assignment or delivery authority.

## Lifecycle and time

Running Class/space/catalog status is effective/historical and revisioned; hard delete after reference is forbidden. Center IANA timezone interprets local recurrence and DST deterministically. Session lifecycle is exactly `SCHEDULED -> DELIVERED | CANCELLED | INTERRUPTED`; recovery creates linked new Session. Later schedule/policy changes never rewrite Session snapshots.

## Mutation safety, idempotency, and concurrency

Materialization is one finite batch with unique Running Class/local date and generic receipt; concurrent horizon/demand/manual attempts converge or return recorded conflict. Capacity computes maximum concurrent occupancy across all applicable intervals sharing Learning Space, counts continuation-linked renewal once, preserves paused seats, and treats `ABOVE_OPTIMAL` as success metadata. Final hard admission happens inside the relevant Booking/Enrollment transaction. Dated override and cancellation state/audit are atomic with expected revision.

## Audit and provenance

Events: `LEARNING_SPACE_CREATED|UPDATED|RETIRED`, `RUNNING_CLASS_CREATED|REVISED|RETIRED`, `RUNNING_CLASS_BLOCKS_REPLACED`, `CALENDAR_EXCLUSION_PUBLISHED|REVISED`, `SESSION_MATERIALIZED|CANCELLED|INTERRUPTED|RECOVERY_CREATED`, `DELIVERY_DATED_OVERRIDE_APPLIED`. Include actor/system, Center/Path/space/class/Session, local+UTC interpretation, versions, reason, before/after references, request/correlation ID.

## Policy and configuration implications

Implement `delivery.materialization.v1` and `delivery.future_reservation.v1` exact payloads/targets. The owning adapter validates and resolves them; no universal hierarchy. Topology/capacity semantics are invariant, specific schedule/override is operational, bindings are deployment config.

## Team Surface Decision

```yaml
surface: DUAL
primary_device: DESKTOP
tos:
  app_family: LOP_HOC
  entry_context: materialized authorized Session only
  footer_items: []
  theme: inherited LOP_HOC
  primary_action: open session operations
  capture_requirements: [materialized Session context]
bo:
  sidebar_group: Learning
  subnavigation: Delivery Calendar
  primary_layout: TIMELINE
shared:
  permission_context: delivery.schedule.manage or session.roster.view plus canonical scope
  cross_domain_links: Center, Path, Operating Cycle, Enrollment, Workforce
founder_layout_review: PENDING
```

Only Core runtime is authorized; new Team shell/navigation waits for UI authority.

## Errors and observability

Use `DELIVERY_HARD_CAPACITY_BLOCKED`, `DELIVERY_SCHEDULE_CONFLICT`, `DELIVERY_CALENDAR_EXCLUDED`, `SESSION_INVALID_STATE`, and `SESSION_MATERIALIZATION_CONFLICT`; reuse validation/not-found/stale/forbidden/policy/dependency errors. Metrics cover resolver/materialization horizon, conflicts, capacity states, retries, and DST/calendar failures without learner PII.

## Required tests

Cover Specialty prerequisite shapes/link uniqueness; all topology mappings; one-weekday/window checks; block bounds/shared Bridge/no capacity bypass; flexible-studio maximum concurrency; shared-space overlap; optimal/hard/null-hard states; paused/future/renewal seat semantics; deterministic DST/exclusion/TermWeek projection; idempotent materialization; exact Session transitions/history; nullable shared Syllabus; permission/scope/public redaction; Policy versioning; migration trigger/delete order; preserved platforms and no stale foreign keys.

## Validation commands

Run full `npm run verify`, fresh isolated migration chain, exact schema/rebase fixture tests, and slice-specific concurrency/DST/integration tests. No remote Wrangler/D1 command is authorized.

## Rollout and rollback safety

Slice A is first and must be independently reviewed. Cutover requires exact-environment preflight, backup, maintenance/traffic plan, preserved-platform verification, post-migration integrity/count checks, and explicit production authorization. Reverse semantic migration is not promised.

## Implementation stop conditions

Stop on unexpected preserved dependencies/triggers; environment drift; ambiguous Syllabus Specialty linkage; need for multi-weekday recurrence, generic resource engine, persisted projections, hard-capacity bypass, Workforce authority change, new policy semantics, or any remote mutation without approval.

## Definition of Done

Slice A target schema/contracts/tests are locally integrated, deterministic across time/capacity cases, preserved infrastructure is proven, legacy reads are gone, and independent audit finds no P0/P1 drift.

## Independent audit

A fresh reviewer checks the exact destructive boundary and target candidate against ADR/spec/shared plan, schema/source/tests, production/dev schema evidence, and preservation ledger before merge or migration.
