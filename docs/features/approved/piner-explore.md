---
title: Legacy Snapshot — Piner Explore
feature_id: piner-explore
feature_kind: LEGACY_SNAPSHOT
document_type: FEATURE_SPEC
spec_status: SUPERSEDED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: RECONSTRUCTED_ONLY
canonical_repo: pino-core
authority: Founder-approved authenticated Piner Explore presentation and interaction contract
surfaces: piner, pino-core
related_adrs: docs/adr/0022-member-session-pending-booking-and-participant-registration.md
code_modules:
---

# Piner Explore

> Historical approved presentation contract, superseded where necessary by `open-studio-plg`, `participation-attendance-visit-diary`, and ADR 0029. Its old Session-family/Booking/Experience assumptions are not implementation authority. Reusable presentation findings may be reconciled into a later Piner handoff.

## Intent

Define the authenticated learner/Parent **Khám phá** surface that presents meaningful upcoming PINO physical experiences while delegating all eligibility, participant identity, Booking, Registration, capacity, confirmation, cancellation, and Attendance truth to canonical Core features.

Doctrine:

> Explore composes opportunities. It does not manufacture access.

Legacy Piner Explore V9-V23 remains product/interaction evidence only.

## Boundary

Piner Explore owns learner/Parent presentation and interaction composition for upcoming physical opportunities:

- one combined upcoming-session surface;
- filtering/sorting/presentation of approved Session families;
- card hierarchy and target-age context;
- locked versus actionable presentation;
- age-mismatch warning/acknowledgement UI;
- current-Student Booking versus other-child Registration interaction routing;
- Parent-facing Booking/Registration status presentation.

It does not own Session/access-offer identity, Member Session Access policy, weekly claims, active-Booking guards, capacity, Booking/Registration lifecycle truth, Attendance, Membership lifecycle, target-age truth, or product-copy storage.

## Combined Explore surface

V1 keeps one combined upcoming surface.

Approved filters:

`Tất cả | Khám Phá | Premium`

Approved underlying Session families come from `member-session-access`:

- `OPEN_STUDIO` -> compact family-facing label `Khám Phá`;
- `PREMIUM_SESSION` -> compact family-facing label `Premium`.

Explore may sort by upcoming date/time and show Path, target-age, and schedule context. Family distinction must not rely on color alone.

Filter/sort behavior is presentation only and cannot alter eligibility or access.

## Canonical access projection

Explore consumes an explicit Core/member-session-access result for each visible opportunity. It must not infer access from Membership labels or local counters.

A presentation result may conceptually represent:

- available for current Student;
- locked;
- age acknowledgement required for current Student;
- other-participant Registration available;
- pending;
- confirmed;
- rejected;
- cancelled;
- full/otherwise unavailable.

Exact transport enum names are technical-readiness work.

## Premium visible-but-locked

When canonical access denies Premium Session booking, Premium Sessions may remain visible in Explore as locked product discovery.

Rules:

- visibility never grants entitlement;
- locked cards do not expose a hidden privileged mutation path;
- never fabricate Premium Journey/session history or pass balances;
- the owning Core access result remains authority for whether the action is allowed.

## Current Student flow

When Core allows the current Student to register:

`Explore -> member-session-access create Booking -> Booking(PENDING)`

Piner renders the returned canonical status.

Parent-facing state must clearly distinguish:

- `PENDING` -> **Đang chờ xác nhận**;
- `CONFIRMED` -> **Đã xác nhận**;
- `REJECTED` -> **Không được xác nhận**;
- `CANCELLED` -> **Đã hủy**.

`Đăng ký` never means the visit is already confirmed.

Parent cancellation delegates to the owning Booking command and re-authorizes the current Parent→Student relationship server-side.

## Age mismatch

### Active Experience, current Student

When Core requires acknowledgement but permits the current Student to continue:

- show the age-fit warning clearly;
- require explicit Parent acknowledgement;
- submit that acknowledgement to the canonical command/evidence boundary;
- do not mutate Student age/profile;
- successful action continues on the current-Student Booking path.

### Other child/sibling

When Core permits another-participant Registration:

- explain that the selected current Student does not match the target age;
- collect at least participant name + age;
- explicitly state that another child will attend;
- submit to canonical pre-canonical Registration;
- never create or mutate a Booking for the active Student;
- do not add the participant to the Household/Student switcher merely because the Registration exists.

This flow remains **inside Piner** for an authenticated Parent, including never-Premium member context where Core permits it. The Parent is not redirected to the public acquisition funnel solely because the participant is another child.

## Status and history presentation

Explore preserves canonical distinctions among available, pending, confirmed, rejected, cancelled, and later Attendance/no-show when intentionally surfaced.

Cancellation provenance may be summarized for the family, for example Parent-cancelled versus PINO-cancelled, while internal audit details remain private.

## No Piner pass ledger

Explore owns no independent pass balance, weekly quota, active-Booking counter, or eligibility ledger.

If a family-facing limit/status is shown, it is rendered from a canonical Core decision/read model. Piner never decrements or recomputes access locally.

## Access Control

### Parent/member

Learner-specific Explore reads require:

`valid member session -> canonical Parent -> currently authorized active Student -> member-specific Explore projection`

Public Session metadata may be reused where intentionally public, but Booking status, eligibility reason, Student age-fit context, and member-specific actions are private.

Every mutation delegates to the owning canonical command and re-authorizes server-side. UI visibility is never authorization.

### TOS

Piner Explore owns no staff mutation. Staff Booking/Registration actions remain governed by `member-session-access` permissions and scopes.

## Platform Foundations Review

### F1 — COMPLETE

Explore owns no canonical business entity. It composes canonical Session/access/Booking/Registration projections and must use canonical IDs/action references from owning domains.

### F2 — COMPLETE

Member reads use `member-authentication`; mutations delegate to `member-session-access`; other-child Registration remains pre-canonical; UI state is not authorization.

### F3 — COMPLETE

Explore renders canonical Session time and lifecycle. Local countdowns/card absence never redefine Booking/Registration state. Past/closed Session presentation is read-model behavior only.

### F4 — COMPLETE / delegated

Explore performs no capacity or lifecycle transaction itself. Retry/idempotency/concurrency belong to owning Core commands. The UI must not optimistic-confirm before canonical state says confirmed.

### F5 — COMPLETE / delegated

Filter/sort/navigation need no business audit. Booking, Registration, age acknowledgement, cancellation, and Staff actions use owning-domain audit.

### F6 — COMPLETE

- Session access matrix = Member Session Access policy;
- family/status copy = Piner Content;
- filter/sort defaults = presentation configuration;
- weekly claims/pass limits = not owned by Explore.

### F7 — COMPLETE in product contract

Family-facing handling must distinguish at least locked/not entitled, age acknowledgement required, pending conflict, full Session, stale transition, dependency unavailable, unauthorized Student/context, and ordinary empty state. Internal diagnostic reasons must not leak private/staff information.

Exact stable transport error codes are technical-readiness work.

## Acceptance Criteria

- Explore shows Khám Phá and Premium opportunities in one surface.
- Filter/sort presentation never changes canonical access.
- Premium Sessions may remain visible-but-locked without granting booking authority.
- Current-Student registration creates Booking(PENDING).
- `Đang chờ xác nhận` and `Đã xác nhận` remain visibly and semantically distinct.
- Age acknowledgement is explicit and delegated to canonical evidence/commands.
- Other-child flow stays in Piner and creates Registration, never current-Student Booking.
- Explore owns no independent pass ledger, capacity, weekly claim, Attendance, or Membership truth.
- Parent cancellation delegates to canonical authorized commands.
- No legacy MutationObserver/DOM access logic becomes production authority.

## Non-goals

- Member Session Access policy redesign;
- Session scheduling;
- TOS Booking operations;
- public Open Studio landing funnel;
- pricing/payment;
- campaign/editorial content feed beyond session opportunities;
- production UI implementation from legacy prototype code.

## Technical Readiness

Not handoff-ready. A future current-main handoff must define the Core Explore/session read DTO, action references, filtering/pagination, status/error mapping, cache/staleness behavior, member command integration, and production Piner UI mapping from frozen prototype evidence.

## Related

- `member-session-access.md`
- `member-authentication.md`
- `membership-continuity.md`
- `piner-home-scene.md`
- `../proposals/piner-member-experience.md`
- `../intakes/piner-cluster-issue-12-2026-08-18.md`
