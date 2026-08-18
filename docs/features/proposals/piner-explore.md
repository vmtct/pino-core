---
title: Piner Explore
feature_id: piner-explore
document_type: FEATURE_SPEC
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Governance reconciliation proposal from Piner issue #12; presentation evidence only until Founder approval
surfaces: piner, pino-core
related_adrs: docs/adr/0022-member-session-pending-booking-and-participant-registration.md
code_modules:
---

# Piner Explore

## Intent

Define the authenticated learner/Parent **Khám phá** surface that presents meaningful upcoming PINO physical experiences while delegating all eligibility, participant identity, Booking, Registration, capacity, confirmation, cancellation, and Attendance truth to canonical Core features.

The governing doctrine is:

> Explore composes opportunities. It does not manufacture access.

Legacy Piner Explore V9-V23 is product/interaction evidence only.

## Boundary

Piner Explore owns learner/Parent presentation and interaction composition for upcoming physical opportunities, including:

- one combined upcoming-session surface;
- filtering/sorting/presentation of approved Session families;
- card hierarchy and target-age context;
- locked versus actionable presentation;
- age-mismatch warning/acknowledgement UI;
- current-Student Booking versus other-child Registration interaction routing;
- pending/confirmed/cancelled/rejected family-facing status presentation.

It does **not** own:

- Session/access-offer canonical identity;
- Member Session Access policy;
- weekly claims or active-Booking guards;
- capacity;
- Booking/Registration lifecycle truth;
- Attendance;
- Membership lifecycle;
- target-age computation/data quality;
- product copy storage.

Those are consumed from `member-session-access`, Session/Delivery, Membership, and Piner Content contracts.

## Session-family presentation

Approved underlying v1 families from `member-session-access`:

- `OPEN_STUDIO` -> compact family-facing label `Khám Phá`;
- `PREMIUM_SESSION` -> compact family-facing label `Premium`.

Explore presents both in one surface. Family distinction should not rely on color alone.

The application may support:

- filter: `Tất cả | Khám Phá | Premium`;
- sort by upcoming date/time;
- Path context;
- target-age context;
- clear date/time hierarchy;
- one primary registration/status action per card.

Exact wording and visual treatment remain Piner Content/UI concerns.

## Access projection

Explore receives an explicit Core/member-session-access result for each visible opportunity rather than deriving access from Membership labels in frontend code.

Conceptual presentation result may include:

- `AVAILABLE_FOR_CURRENT_STUDENT`;
- `LOCKED`;
- `AGE_ACK_REQUIRED_CURRENT_STUDENT`;
- `OTHER_PARTICIPANT_REGISTRATION_AVAILABLE`;
- `PENDING`;
- `CONFIRMED`;
- `REJECTED`;
- `CANCELLED`;
- `FULL` / otherwise unavailable.

Exact enum names are technical-readiness work. The invariant is that presentation consumes canonical decisions and does not recalculate them.

## Current Student flow

When Core says the current Student may register:

`Explore card -> member-session-access create Booking -> Booking(PENDING)`

Piner then presents the returned canonical Booking status.

`Đăng ký` must never be rendered as though the visit is already confirmed. Pending and confirmed states remain visibly distinct.

Parent cancellation delegates to the owning Booking command and must re-authorize the current Parent→Student relationship server-side.

## Age-mismatch flows

### Active Experience current Student

When Core requires age acknowledgement but allows the current Student to continue:

- Piner presents the warning clearly;
- Parent explicitly acknowledges;
- acknowledgement is sent to the canonical command/evidence boundary;
- Piner does not mutate Student age/profile;
- successful action continues on the current-Student Booking path.

### Other child/sibling

When Core permits another-participant Registration:

- state clearly that the selected current Student does not fit the target age;
- collect at least participant name + age as required by `member-session-access`;
- state that another child will attend;
- submit to canonical Registration rather than current-Student Booking;
- confirmation/status language must not imply that the active Student was booked.

The other participant does not become part of the Household/authorized Student switcher merely because this Registration exists.

## Booking/status presentation

Piner must preserve canonical distinction among:

- available/not yet requested;
- `PENDING`;
- `CONFIRMED`;
- `REJECTED`;
- `CANCELLED`;
- Attendance/no-show when later intentionally surfaced.

Cancellation provenance may be summarized to the family when useful, e.g. Parent versus PINO cancellation, but internal audit details remain private.

## Empty, locked, and return states

Explore should remain coherent for:

- never-Premium Khám Phá learner;
- active Experience;
- active paid Premium;
- Paused Premium;
- Experience ended;
- paid Premium ended/re-entry.

Premium Session may remain visible but locked in states where canonical access denies booking. This is product discovery, not entitlement.

Never fabricate Premium Journey/session history or fake pass balances to make the screen look populated.

## Access Control

### Parent/member

Explore reads require valid member session + authorized active Student for learner-specific state.

Public Session metadata may be reused where intentionally public, but Booking status, eligibility reason, Student age-fit context, and member-specific actions are private member projections.

All mutations delegate to `member-session-access` commands and re-authorize server-side.

### TOS

Piner Explore itself owns no staff mutations. Staff confirmation/rejection/cancellation permissions remain in `member-session-access`.

## Platform Foundations Review

### F1 — IN_PROGRESS

Explore owns no canonical business entity. It composes Session/access/Booking/Registration projections. Technical readiness must define a stable read DTO/action target contract without creating Piner-local business IDs.

### F2 — ALIGNED with governed dependencies

Member read uses `member-authentication`. Mutations delegate to `member-session-access`. UI visibility never authorizes.

Need final degraded/public/private field classification in handoff.

### F3 — IN_PROGRESS

Explore renders canonical Session start time and Booking/Registration lifecycle. It must not use local countdown heuristics as authority. Past/closed Session handling and pagination horizon remain presentation/read-contract work.

### F4 — NOT_APPLICABLE for shell composition

Explore does not implement capacity/Booking transactions. Client retries use owning-domain command idempotency. UI must not optimistic-confirm a Booking before Core returns confirmation state.

### F5 — NOT_APPLICABLE for reads

Explore navigation/filter/sort does not require business audit. Age acknowledgement/Booking/Registration/cancellation audit belongs to owning domains.

### F6 — IN_PROGRESS

- Session access matrix = Member Session Access policy;
- family labels/copy = Piner Content;
- filter/sort defaults = presentation configuration unless later proven material policy;
- no pass ledger/weekly quota is owned by Piner.

### F7 — GAP

Need stable family-facing mapping for unauthorized/locked, acknowledgement required, pending conflict, full Session, stale transition, unavailable dependency, and ordinary empty state without leaking internal reasons.

## Founder Review / Decisions Required

Before approval, confirm the smallest remaining Explore presentation choices:

1. Keep one combined upcoming surface with `Tất cả | Khám Phá | Premium` filtering rather than separate destinations.
2. Keep Premium Sessions visible-but-locked when canonical access denies booking, rather than hide them.
3. Keep Parent-facing status vocabulary explicitly distinguishing `Đang chờ xác nhận` from `Đã xác nhận`.
4. Keep other-child Registration inside Piner as an in-place flow rather than redirecting the authenticated Parent to the public web funnel.
5. Confirm that Explore owns no separate pass balance/counter and only presents canonical Core eligibility/status.

## Acceptance Criteria for approval direction

- Explore shows approved Session families together in one learner/Parent surface.
- Filter/sort/card presentation never changes canonical eligibility.
- Piner consumes canonical access result rather than inferring it from lifecycle labels.
- Current-Student registration creates Booking(PENDING), not local confirmed state.
- Pending and confirmed are visually/semantically distinct.
- Age acknowledgement is explicit and delegated to canonical evidence/command handling.
- Other-child flow creates Registration and never current-Student Booking.
- Premium locked cards may be shown for discovery without granting access.
- Parent cancellation delegates to authorized canonical commands.
- Explore does not own Attendance, capacity, weekly claims, active-Booking guard, or Membership truth.

## Non-goals

- Member Session Access policy redesign;
- Session scheduling;
- TOS Booking operations;
- public Open Studio landing funnel;
- pricing/payment;
- campaign/editorial content feed beyond session opportunities;
- production UI implementation from legacy MutationObserver/DOM prototype code.

## Technical Readiness

Not ready. After Founder approval, define the Core Explore/session read DTO, action references, filtering/pagination, status/error mapping, cache/staleness behavior, member command integration, and Piner UI handoff from the frozen prototype evidence.

## Related

- `../approved/member-session-access.md`
- `../approved/member-authentication.md`
- `../approved/membership-continuity.md`
- `../approved/piner-home-scene.md`
- `piner-member-experience.md`
- `../intakes/piner-cluster-issue-12-2026-08-18.md`
