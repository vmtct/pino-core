---
title: Operating Cycle Foundation Runtime Handoff v3 — TermWeek CRUD Amendment
document_type: IMPLEMENTATION_HANDOFF
feature_id: operating-cycle-foundation
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved private BO TermWeek CRUD amendment to the Operating Cycle Foundation
parent_spec: docs/features/approved/operating-cycle-foundation.md
supersedes: docs/features/approved/operating-cycle-foundation-runtime-handoff-v2.md
---

# Operating Cycle Foundation Runtime Handoff v3 — TermWeek CRUD Amendment

## Purpose

Supersede v2 for the bounded Founder-approved TermWeek correction continuation. The neutral `Term` and `TermWeek` foundation remains unchanged; v3 keeps private BO creation and additionally authorizes guarded update/delete of existing TermWeeks without adding Term update, import, public transport, automatic cadence/rhythm, or lifecycle semantics.

## Scope

Core may expose private BO commands to create canonical Terms and TermWeeks and to update/delete existing TermWeeks. Team BO may present those commands through the existing Delivery Activation surface and consume canonical `delivery/bootstrap-state` operational reads.

TermWeek update is an operational correction of code, ordinal, date range, and rhythm only. It MUST preserve the existing Term parent and canonical TermWeek identity. TermWeek delete is allowed only while referential integrity proves that no operational record references the TermWeek; referenced rows fail closed and are never cascaded.

The continuation also authorizes the minimum supporting contract changes: dedicated Operating Cycle permission, actor-bound audit, command-receipt replay/idempotency, and bounded Session/Registration read fields needed to retire obsolete BO startup reads.

## Non-goals

No Term update, TermWeek re-parenting, import, production data seed, automatic cadence/rhythm policy, Workforce implementation, scheduling compiler change, public/member/TOS write, new Session lifecycle, Registration lifecycle change, cascading destructive delete, or production deployment is authorized here.

## Dependencies and prerequisites

`center-identity` remains the canonical active-Center authority. Access Control provides BO surface entitlement, scoped authorization, permission-registry reconciliation, actor context, audit, and command receipts. Existing Delivery/Participation contracts remain owners of Session and Registration semantics.

The Team consumer requires this Core authority to be present on canonical Core main before its Merge Gate can pass.

## Module and ownership boundary

`src/modules/operating-cycle` owns Term/TermWeek identity and invariants. Core BO transport owns server authorization/adaptation. Team owns presentation only and must not query or mutate Core persistence directly.

Legacy `path-programs`, `running-classes`, `syllabi`, and `sessions` list endpoints are not reintroduced.

## Canonical model and contracts

Term remains `centerId + code + displayName + startDate + endDate`. TermWeek remains `termId + code + ordinal + startDate + endDate + rhythmKey`. UUIDv7 IDs, uniqueness, containment, non-overlap, and contextual-only rhythm semantics remain the parent-spec authority.

Private BO adds `POST delivery/terms`, preserves `POST delivery/term-weeks`, and adds `POST delivery/term-weeks/:id/update` plus `POST delivery/term-weeks/:id/delete`. `delivery/bootstrap-state` is the bounded BO startup read and exposes each TermWeek `updatedAt` concurrency token; `GET sessions/:sessionId/registrations` is the bounded Session-scoped Registration read.

## Persistence and migration

No new schema migration is required. Existing `terms`, `term_weeks`, `command_receipts`, and `audit_events` storage is reused. D1 uniqueness, containment, and non-overlap guards remain authoritative.

State + actor audit + command receipt must commit in one D1 atomic batch for protected BO create/update/delete commands. Existing foreign-key restrictions remain authoritative for delete and no cascade is introduced.

## Access and trust boundary

Require BO surface entitlement plus `operating_cycle.manage` in canonical GLOBAL or CENTER scope. The TermWeek Center is proven from the persisted Term/explicit Center pair and mismatches fail closed. Update/delete authorization never trusts caller labels or Term identity; Core resolves persisted TermWeek → Term → Center authority.

Founder retains canonical protected full-access semantics through the permission registry; custom roles receive no implicit grant. No public, member, or TOS mutation route is authorized. UI labels, email, role names, and caller-selected scope never substitute for server authorization.

## Lifecycle and time

No lifecycle state is introduced. Term and TermWeek ranges remain inclusive local calendar dates. Current-Term display derives the local date from the selected Center timezone, never by slicing UTC. TermWeek update changes only mutable operational fields and advances `updatedAt`; delete removes only an unreferenced TermWeek and creates no replacement identity.

The BO may prefill identity-only convenience such as next `Wxx` code and ordinal. It MUST NOT infer a seven-day range, ISO/Monday week identity, rhythm, or cadence; dates and rhythm remain explicit operator decisions.

## Mutation safety, idempotency, and concurrency

BO Term/TermWeek creation and TermWeek update/delete require `Idempotency-Key`. Core fingerprints method + normalized path + body, hashes the key, and stores replay evidence atomically with state and audit.

Update/delete additionally require the exact canonical `expectedUpdatedAt` projected by `delivery/bootstrap-state`. A stale token conflicts instead of silently overwriting or deleting newer state. Same key + same request replays the same canonical result; changed request conflicts. Concurrent duplicates may produce only one committed state/audit/receipt. Native internal creation remains outside this external retry promise.

## Audit and provenance

Successful BO creation records actor-bound `OPERATING_CYCLE_TERM_CREATED` or `OPERATING_CYCLE_TERM_WEEK_CREATED`. Successful TermWeek correction records `OPERATING_CYCLE_TERM_WEEK_UPDATED` with bounded before/after fields; successful deletion records `OPERATING_CYCLE_TERM_WEEK_DELETED` with the deleted canonical snapshot. Each protected command records audit in the same atomic boundary as state and receipt.

Permission-registry reconciliation remains additive and auditable; a new permission never grants itself to existing custom roles.

## Policy and configuration implications

Canonical identity, containment, uniqueness, non-overlap, authorization, explicit dates, and replay safety are invariants. Typical cadence and rhythm meaning remain product/business policy. Particular Term/TermWeek values are operational decisions. No new Policy Center stream or deployment configuration is introduced.

## Team Surface Decision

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
  sidebar_group: existing Delivery / Operations
  subnavigation: existing Delivery Activation and BO operational routes
  primary_layout: FORM
shared:
  permission_context: team.bo.access + operating_cycle.manage + existing read permissions
  cross_domain_links: [PLT-DELIVERY, PLT-PARTICIPATION]
founder_layout_review: APPROVED
```

Team uses existing BO shell/navigation. Term/TermWeek controls must be explicit controlled writes. Edit pre-fills the selected canonical TermWeek; delete requires explicit operator confirmation and warns that referenced TermWeeks are protected. Operational overview/running-class/session lists use canonical bootstrap data. Legacy primary-Syllabus compatibility state remains distinct from exact shared SyllabusVersion binding.

## Errors and observability

Missing/invalid Center or Term, missing TermWeek, invalid date/rhythm/ordinal, duplicate code/ordinal, outside-parent dates, overlap, scope denial, stale `expectedUpdatedAt`, referenced-delete restriction, idempotency conflict, and dependency/persistence failures retain stable Core errors. Raw D1 failures and sensitive contact payloads are not exposed. Existing request correlation remains authoritative.

## Required tests

Cover dedicated permission registration and Center-scope denial; Founder registry reconciliation without privilege drift; Term and TermWeek create/replay/changed-request conflict; TermWeek update/delete exact replay; stale optimistic token; cross-Center denial; referenced delete rejection; containment/non-overlap failures; exactly-once actor audit + receipt; canonical bootstrap `updatedAt`; Session-scoped Registration read; Team idempotency-header enforcement; bounded dynamic host routes; Center-timezone current-Term resolution; no inferred TermWeek dates/rhythm; and retirement of legacy BO startup calls.

## Validation commands

Run `git diff --check`, `npm run verify:feature-contracts`, `npm run typecheck`, focused Operating Cycle/BO/Access tests, repository lint, full behavioral tests with the repository-supported harness, a Wrangler dry-run build, Team `npm run pino:verify`, and exact-head CI.

## Release risk classification

Class C / CRITICAL while this coordinated authority + protected BO mutation change is pre-merge. Core authority must land and be re-attested before Team consumer promotion. This handoff grants no staging or Production release authority.

## Rollout and rollback safety

Core authority is a prerequisite for Team. Coordinated release MUST merge and re-attest the Core candidate carrying this v3 handoff before Team. Team fails Merge Gate if canonical Core main lacks this authority or materially differs from the reviewed dependency.

No schema rollback is needed. Rollback removes the new BO correction surface without rewriting history. Any TermWeek already updated or legitimately deleted before rollback remains represented by immutable audit/receipt evidence; never reinterpret durable Operating Cycle facts. Referenced operational rows are never deleted by this feature.

## Implementation stop conditions

Stop for new governance approval if implementation requires Term update, TermWeek re-parenting, lifecycle transitions, cascading delete, public/TOS writes, automatic cadence/rhythm, destructive migration, direct Team persistence, a broader permission, or a new shell/navigation model.

## Definition of Done

Core and Team candidates are self-tested, exact-head CI is green, DEV self-audit and the single independent-review findings are remediated, the registry selects this v3 authority, Core-first ordering is explicit, and the DEV chat has not merged, deployed, or mutated Production.

## Independent audit

One current-policy INDIE round reviews exact candidate/current-main context. Blocking findings are aggregated, remediated, and self-tested; no second INDIE round is required by the Founder one-round decree unless a later material change creates a new candidate/evidence cycle.
