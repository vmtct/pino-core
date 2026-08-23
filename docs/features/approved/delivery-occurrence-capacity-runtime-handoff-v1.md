---
title: Delivery Occurrence Capacity Runtime Handoff v1
document_type: CODEX_HANDOFF
feature_id: delivery-occurrence-capacity
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_CODEX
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

## Persistence and migration

The Slice A migration implements the reviewed greenfield destructive sequence in the shared plan. Prerequisite rows enforce `MODULE` xor `FAMILY_LEVEL` shape and AND semantics. Syllabus has one non-contradictory Specialty resolution path. Running Class effective changes preserve materialized Session history. Exclusions use `HOUSE | PATH | RUNNING_CLASS` and approved reasons. Do not persist projections absent measured need and later approval.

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

## Codex stop conditions

Stop on unexpected preserved dependencies/triggers; environment drift; ambiguous Syllabus Specialty linkage; need for multi-weekday recurrence, generic resource engine, persisted projections, hard-capacity bypass, Workforce authority change, new policy semantics, or any remote mutation without approval.

## Definition of Done

Slice A target schema/contracts/tests are locally integrated, deterministic across time/capacity cases, preserved infrastructure is proven, legacy reads are gone, and independent audit finds no P0/P1 drift.

## Independent audit

A fresh reviewer checks the exact destructive boundary and target candidate against ADR/spec/shared plan, schema/source/tests, production/dev schema evidence, and preservation ledger before merge or migration.
