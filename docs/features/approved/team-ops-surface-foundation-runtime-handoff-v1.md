---
title: Team Ops Surface Foundation F0 Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: team-ops-surface-foundation
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Team Ops Surface Foundation spec
parent_spec: docs/features/approved/team-ops-surface-foundation.md
---

# Team Ops Surface Foundation F0 Handoff v1

## Purpose

Authorize the bounded `PLT-TOS/F0-TEAM` reconcile that materializes the already Founder-approved Team Surface Doctrine on current `pino-team-os` main.

## Scope

From current Team OS main:

- make `/` the neutral TOS Home rather than redirecting directly to Workforce;
- expose Home + `Ca làm`, `Lớp học`, `Việc`, and `Pinoria` as the global bottom navigation;
- centralize navigation definitions in reusable TOS shell code;
- replace global route-list footers inside Workforce, Classroom, and Pinoria with contextual app-family footers;
- keep Home as the header escape hatch inside apps;
- materialize `Việc` as an honest empty-state shell with no invented backend/task truth;
- retain Open Studio's current `app_family: NONE` placement until a separate approved decision changes it;
- add tests that freeze these F0 navigation invariants.

## Non-goals

No Core schema/API/runtime change, new permission, Access policy change, Attendance/Visit/Diary semantic change, task engine, Open Studio relocation, BO IA redesign, production deployment, DNS/Access/binding mutation, or wholesale prototype cherry-pick.

The existing Classroom responsibility drift is explicitly not corrected by this F0 packet because current evidence creation is coupled to Attendance settlement. That debt remains visible for a later bounded domain/surface reconciliation and must not be interpreted as Founder approval of the drift.

## Dependencies and prerequisites

- `PLT-ACCESS` canonical TOS perimeter contract is available and remains unchanged.
- Founder-approved `pino-team-os/docs/tos-adaptive-workspace-doctrine-v1.md` and reusable `TosShell` are present on current Team main.
- Prototype commit `3cbd361` is UX evidence only; implementation begins from current Team main.

## Module and ownership boundary

Core owns only registry/spec/handoff authority for `PLT-TOS`. `pino-team-os` owns the presentation implementation under `app/components/tos-shell/` plus page composition. Domain APIs and feature clients remain owned by their existing features.

## Canonical model and contracts

```text
TOS Home
  Home | Ca làm | Lớp học | Việc | Pinoria
                  |
                  +--> entering app replaces the entire footer

Ca làm
  Hôm nay | Lịch | Đăng ký | Check | Chấm công

Lớp học
  contextual pedagogy navigation, extended only by approved learning increments

Việc
  attention shell; empty until owning-domain projections exist

Pinoria
  Hiện diện | Điểm danh | later approved Pinoria contextual entries
```

Every contextual footer is maximum five items. No feature may append itself to the global footer merely because it has a route.

## Persistence and migration

None. No D1/R2/Notion or migration change.

## Access and trust boundary

No authorization change. TOS staff-session perimeter and Core authorization remain mandatory. Navigation visibility does not grant feature access. `/tasks` must be protected by the same TOS staff-session host boundary as other TOS operational routes.

## Lifecycle and time

No business lifecycle. Home's date is presentation-only in `Asia/Ho_Chi_Minh`.

## Mutation safety, idempotency, and concurrency

NOT_APPLICABLE to F0. Existing mutations are untouched.

## Audit and provenance

No new domain audit event. The Core governance PR, exact Team implementation SHA, CI, and independent audit are the durable evidence.

## Policy and configuration implications

F0 materializes Founder-approved presentation invariants only. It does not create configurable policy or change deployment configuration.

## Team Surface Decision

```yaml
surface: TOS
primary_device: MOBILE

tos:
  app_family: NONE
  entry_context: neutral Team Home
  footer_items: [Home, Ca lam, Lop hoc, Viec, Pinoria]
  theme: home neutral; contextual app theme after entry
  primary_action: enter the correct work context
  capture_requirements: NONE

bo:
  sidebar_group: NONE
  subnavigation: unchanged
  primary_layout: NONE

shared:
  permission_context: PLT-ACCESS remains canonical authority
  cross_domain_links: only to existing owning-domain TOS routes

founder_layout_review: APPROVED
```

## Errors and observability

Do not add fallback business data. Existing feature pages retain their current error handling. `Việc` shows an explicit no-projection/empty state until canonical attention projections exist.

## Required tests

- `/` renders TOS Home instead of redirecting to `/dashboard`.
- global footer order is Home, Ca làm, Lớp học, Việc, Pinoria and contains at most five items.
- contextual footers contain no Home item and contain at most five items.
- Workforce, Classroom, Pinoria, and Open Studio consumers use centralized navigation definitions rather than locally recreating global route footers.
- `/tasks` remains inside the TOS staff-session perimeter.
- existing Reception Attendance separation tests still pass after Pinoria nav centralization.
- repository full test/typecheck/lint/build passes with no new errors.

## Validation commands

Team OS: focused TOS navigation/Reception tests, then `npm run pino:verify`.

Core governance: `npm run features:index`, `npm run verify:feature-contracts`, then repository-standard verification required by CI.

## Release risk classification

**Class C / HIGH** release safety profile under PAP-185: F0 adds `/tasks` to the protected TOS staff-session perimeter, so the release carries the canonical `AUTHN_OR_AUTHZ` risk signal even though the page itself is presentation-only. Full staging E2E, production preflight, controlled promotion, exact artifact, green CI, independent review, rollback readiness, and production smoke are mandatory. A production deploy is never implied by merge.

## Rollout and rollback safety

Rollback is source rollback to the prior Team deployment. There is no data migration or compatibility window. Production promotion requires explicit release authorization after exact-candidate audit; this handoff authorizes only source/PR preparation.

## Implementation stop conditions

Stop if implementation requires a new global app family, more than five contextual items, a new theme family, weakened Access checks, a new backend/task truth, BO/TOS collapse, or domain semantic changes. Surface responsibility debt outside F0 must remain explicit rather than silently bundled.

## Definition of Done

Core registry/spec/handoff are canonical and internally valid; Team implementation is based on current main; focused and full validations pass; exact Team SHA has independent spec/code/test audit with no unresolved P0/P1; PR is merge-ready; no production mutation occurred.

## Completion evidence

`PLT-TOS/F0-TEAM` completed source/local integration through pino-team-os PR #274: audited exact candidate `b4dfd825b69c30ea5964d9f1402ffc7cdc4fdc52`, audited Team base `9487dedebc7da1e19ef8d53b99773a623130e729`, exact-head CI and Workers Build PASS, 213/213 Team tests plus typecheck/build PASS, independent `AUDIT_PASS_NO_P0_P1`, and merged Team main `f13efccab4962d7a7766be6828dc28fdc75543ef`. This completion does not satisfy or bypass the Class C production release gates.

## Independent audit

A fresh reviewer must compare the approved `PLT-TOS` spec/handoff, Founder-approved Team Surface Doctrine, exact Team diff, tests, and current main. Audit must explicitly verify Home/global app-family IA, contextual footer replacement/max-five rule, Home header escape, TOS/BO separation, Access non-authority of UI state, honest `Việc` empty state, and that out-of-scope Classroom responsibility debt is not misreported as fixed.
