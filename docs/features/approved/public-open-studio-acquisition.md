---
title: Legacy Snapshot — Public Open Studio Acquisition
feature_id: public-open-studio-acquisition
feature_kind: LEGACY_SNAPSHOT
document_type: FEATURE_SPEC
spec_status: SUPERSEDED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: RECONSTRUCTED_ONLY
canonical_repo: pino-core
authority: Founder-approved public commercial Open Studio acquisition, routing, lead-verification, and quota contract
surfaces: pino-web, pino-core, pino-team-os, piner
related_adrs: docs/adr/0006-open-studio-delivery.md, docs/adr/0019-pino-member-authentication-boundary.md, docs/adr/0022-member-session-pending-booking-and-participant-registration.md
code_modules:
---

# Public Open Studio Acquisition

> Historical approved acquisition contract, superseded by `open-studio-plg`, `participation-attendance-visit-diary`, and ADR 0029. Weekly public quota, Trial/Experience, and legacy Open Studio assumptions are not greenfield implementation authority. `implementation_status: NOT_STARTED` remains unchanged.

## Intent

Define the low-friction commercial-site Open Studio acquisition flow without weakening the canonical member-authentication boundary.

The governing doctrine is:

> Phone may route and identify a lead contact. Phone does not authenticate a PINO member.

Commercial Open Studio is an acquisition surface. PINO Space/Piner is the authenticated relationship surface.

## Approved commercial acquisition flow

For a family that has not yet entered the canonical PINO member-account flow:

`choose Open Studio Session -> enter phone -> public lead routing -> Public Lead Registration -> temporary seat hold -> PINO contact verification through Zalo/manual follow-up -> confirmation -> Attendance | No-show | Cancellation`

Rules:

- phone alone is sufficient to submit the low-friction public lead registration;
- OTP is not required to submit this public acquisition registration;
- the phone is contact identity/routing input, not proof of Parent/member authentication;
- public submission does not issue a PINO member session;
- public submission does not expose private Parent/Student/member state;
- public submission does not require or create a canonical Student merely to hold a seat;
- PINO may verify the lead manually through Zalo before confirmation;
- Zalo/manual verification is `Lead Contact Verification`, not Member Authentication;
- a successful active Public Lead Registration may hold one Session seat according to the owning Registration/capacity policy;
- Attendance remains distinct from confirmation.

## Existing PINO Space routing

When the supplied phone can be safely classified as belonging to an existing PINO Space/member context, the commercial site does not continue through the anonymous lead-registration lane.

Approved route:

`phone -> coarse Core routing decision -> PINO Space/Piner -> OTP -> PINO member session -> authorized Student context -> authenticated member Session access/Booking flow`

The commercial pre-auth routing response may expose only a coarse decision such as:

- `PUBLIC_LEAD`
- `PINER_AUTH`

It must not expose before member authentication:

- Parent name or Parent ID;
- Student name, Student ID, count of Students, or birth/profile data;
- Membership/Premium/Experience status;
- subscription/payment history;
- Booking history;
- entitlement/quota details;
- any other private member state.

A presentation such as `Bạn đã có PINO Space. Xác minh số điện thoại để tiếp tục đặt chỗ.` is allowed because it reveals only the intentionally approved coarse routing state.

This is the explicit public-routing exception contemplated by the Member Authentication specification. It does not generalize phone-only authorization to any private member endpoint.

## Public lead quota

Unauthenticated public acquisition quota and authenticated member entitlement are distinct concepts.

### Public acquisition quota

Before canonical Student/member context exists, Core may enforce a coarse anti-abuse/acquisition quota using normalized phone plus the canonical PINO-local week/history.

Approved behavior:

- the quota limits repeated public lead registrations without pretending the phone is a member credential;
- the quota is acquisition policy, not canonical Student entitlement;
- if the public flow believes the weekly quota is exhausted, the commercial UX may warn the lead and offer a direct `Chat với PINO` / Zalo correction path;
- staff may manually verify/correct the operational case through an approved trusted workflow;
- the public response must not explain private member/account history as the reason for the block.

### Authenticated member quota

Once the family enters PINO Space and authenticates:

- quota/eligibility is evaluated from canonical Parent -> authorized Student -> Membership/Access/Session policy;
- phone-level public heuristics do not override canonical Student entitlement;
- the authenticated owning feature remains authoritative for Booking/access/capacity decisions.

## Lead Contact Verification

Manual Zalo verification is an operational lead lifecycle step.

Conceptual public lead lifecycle:

`PUBLIC_LEAD -> REGISTRATION_HOLDING -> CONTACT_VERIFIED -> CONFIRMED -> ATTENDED | NO_SHOW | CANCELLED`

Exact persistence/status names are technical-readiness detail.

Invariants:

- verification does not issue a PINO member session;
- verification does not make phone a reusable private-data credential;
- verification may support trusted confirmation/follow-up of the public Registration;
- staff action retains actor/time/source provenance as required by the Registration workflow;
- Attendance remains the trusted event for identity-promotion/Experience consequences where the owning feature requires it.

## First Attendance and account bootstrap

For a genuinely new lead, the intended progression is:

`commercial lead Registration -> contact verification -> confirmed attendance -> canonical identity resolution/promotion -> PINO Space account bootstrap -> future OTP-authenticated member use`

Rules:

- no canonical Student is created merely because a phone submitted a public Registration;
- identity promotion follows the canonical Registration/Attendance/Identity rules;
- no-show does not create canonical identity solely from the public lead submission;
- after the family has entered the PINO member flow, authenticated PINO Space becomes the primary Session-booking route.

## Registration versus Booking

The public commercial flow creates a pre-canonical Registration/lead reservation boundary, not an authenticated canonical Student Booking.

- **Public Lead Registration** — low-friction pre-canonical acquisition record/seat hold.
- **Booking** — canonical reservation for an already canonical, currently authorized Student under the authenticated member Session-access contract.

Commercial acquisition must not silently create an authenticated Student Booking from phone alone.

## Participant data

The low-friction web entry may be contact-first.

The public flow is not required to fabricate a canonical participant identity before submission. Participant information may be completed through the approved acquisition/verification/check-in workflow, subject to the final technical contract.

Any later identity promotion must use canonical Identity rules and trusted evidence rather than name/phone matching heuristics.

## Access control and trust zones

### Public commercial trust zone

Allowed before authentication:

- public Session projection;
- normalized phone input;
- coarse `PUBLIC_LEAD | PINER_AUTH` routing result;
- public acquisition quota decision;
- Public Lead Registration submission/status copy appropriate to the public funnel.

Not allowed before authentication:

- private member profile;
- Student identity/list;
- Membership/subscription state;
- member Booking history;
- canonical member entitlement details;
- any action that requires an authenticated Parent principal.

### Authenticated member trust zone

Protected member operations require:

`valid PINO member session -> canonical Parent -> currently authorized Student -> owning-domain access decision`

The public routing decision never substitutes for this authorization.

## Capacity and confirmation

- Session capacity remains Core/database-authoritative;
- an accepted public lead Registration may create an active temporary hold under the canonical Registration capacity contract;
- public availability is advisory; final-seat admission is Core-authoritative;
- contact verification and confirmation are distinct from Attendance;
- cancellation/expiry/no-show release or retain capacity/claims only according to the owning Registration/Session policy;
- the web app must not implement compensating Notion capacity logic.

## Policy ownership

### Invariants

- phone-only public acquisition is permitted;
- phone-only private member access is not permitted;
- public routing leaks only a coarse next-action decision;
- Public Lead Registration and canonical Student Booking remain distinct;
- Zalo/manual lead verification is not Member Authentication;
- canonical member entitlement wins after authentication;
- public web does not own capacity or membership truth.

### Public Open Studio acquisition policy

- low-friction phone-only submission for new leads;
- coarse phone/week acquisition quota before member context exists;
- manual PINO/Zalo correction path when the public quota is believed exhausted;
- existing member context routes to PINO Space OTP rather than continuing the anonymous lead lane.

### Presentation

- commercial warning, CTA, and Zalo/chat wording remain presentation/CMS concerns;
- copy must not leak private account facts.

## Mutation safety and observability

Technical readiness must ensure:

- retry-safe public route classification/registration submission;
- no duplicate logical Registration from network retry;
- race-safe capacity hold;
- no cross-member/private-data leak from routing lookup;
- rate/abuse controls for phone route lookup and public submission;
- stable public failure classes for quota, Session full/closed, invalid phone, duplicate/retry, and dependency unavailable;
- logs/audit avoid raw unnecessary member/child data and never store OTP/session secrets.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity — COMPLETE

- Canonical owner: Core public Registration/intake + Identity/Auth routing boundary, with Session/capacity owned by Delivery and authenticated Booking owned by Member Session Access.
- Phone is an external contact identifier, not canonical Parent/Student identity.
- Public Registration remains pre-canonical.

### F2. Access Control, Actor Context, and Trust Zone — COMPLETE

- Public commercial lane is explicitly unauthenticated and exposes only coarse routing/public acquisition data.
- Existing-member lane requires Member Authentication before private state or Student Booking.
- Manual Zalo verification is trusted operational lead handling, not member login.

### F3. Lifecycle and Time — COMPLETE at product-contract level

- public lead holding/contact verification/confirmation/attendance remain distinct;
- public acquisition quota uses PINO-local week semantics;
- seat-hold expiry remains owned by Registration/capacity technical policy;
- authenticated member lifecycle remains separate.

### F4. Mutation Safety, Idempotency, and Concurrency — COMPLETE at product-contract level

- public registration retry, duplicate handling, route lookup, quota, and capacity must be database-authoritative/retry-safe;
- no phone-only private mutation is permitted;
- exact SQL/idempotency/rate-limit details are technical readiness.

### F5. Audit and Change Provenance — COMPLETE at product-contract level

- material contact verification/confirmation/cancellation and trusted correction preserve actor/source/time provenance;
- routine anonymous route lookup need not create a business audit event;
- security/abuse telemetry must remain privacy-safe.

### F6. Policy, Configuration, and Decision Ownership — COMPLETE

- public lead quota is an acquisition policy;
- authenticated quota/eligibility belongs to canonical member access;
- routing and privacy boundaries are invariants;
- wording is presentation.

### F7. Errors, Observability, and Operational Failure — COMPLETE at product-contract level

Stable public outcomes must distinguish at least:

- `PUBLIC_LEAD` versus `PINER_AUTH` route;
- invalid phone;
- acquisition quota blocked;
- Session full/closed/not bookable;
- duplicate/retry-safe success;
- dependency unavailable;
- generic privacy-safe routing failure.

## Acceptance Criteria

- A new lead can reserve an eligible Open Studio seat from the commercial site with phone only.
- Phone-only submission does not expose private member/Student data and does not issue a member session.
- An existing PINO Space context receives only a coarse redirect-to-auth result before OTP.
- Existing members complete OTP/member-session authorization before Student-based Booking.
- Public acquisition quota can use phone/week history without being treated as member entitlement.
- A blocked public lead is offered a PINO/Zalo correction path without private-account leakage.
- Zalo/manual verification remains a lead-verification operation, not authentication.
- Public Registration and authenticated Student Booking stay distinct.
- Core owns capacity/hold correctness and the web remains presentation/adapter only.
- First trusted Attendance may feed canonical identity/account bootstrap under the owning Identity/Registration contracts.

## Non-goals

- production OTP provider selection;
- Piner member UI implementation;
- Membership Continuity implementation;
- authenticated Member Session Access implementation;
- billing/pricing;
- full CRM/support case management;
- generic public identity discovery;
- auto-creating Student/guardianship from phone alone.

## Technical Readiness

Founder-approved behavior is **not yet handoff-ready**.

Technical readiness must define:

- exact public Core route-classification API and privacy/rate-limit behavior;
- safe determination of `PUBLIC_LEAD | PINER_AUTH` without exposing member state;
- public acquisition quota persistence/key/window/correction semantics;
- contact-first Public Registration persistence and participant-completion rules;
- relationship to current `lead_public_registrations` and capacity-hold persistence;
- trusted Zalo/contact-verification command and Founder/TOS authorization;
- idempotency/duplicate/concurrency rules;
- status/transition mapping onto current Registration lifecycle;
- production public API contracts consumed by `pino-web`;
- cutover/retirement of the legacy Notion-backed `/api/open-studio/book` path;
- regression tests proving privacy, low-friction submission, routing, quota correction, and capacity correctness.

Do not preserve the legacy pino-web phone-only Member Space, Notion OS Pass, or Notion Booking implementation merely for compatibility.

## Related

- `member-authentication.md`
- `member-session-access.md`
- `../current/open-studio.md`
- `../current/registration-attendance.md`
- `../../adr/0006-open-studio-delivery.md`
- `../../adr/0019-pino-member-authentication-boundary.md`
- `../../adr/0022-member-session-pending-booking-and-participant-registration.md`
