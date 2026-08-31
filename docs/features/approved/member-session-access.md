---
title: Legacy Snapshot — Member Session Access
feature_id: member-session-access
feature_kind: LEGACY_SNAPSHOT
document_type: FEATURE_SPEC
spec_status: SUPERSEDED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: RECONSTRUCTED_ONLY
canonical_repo: pino-core
authority: Founder-approved authenticated member Session access, Booking, Registration, age-fit, and TOS Booking Management contract
surfaces: piner, pino-core, pino-team-os, pino-web
related_adrs: docs/adr/0006-open-studio-delivery.md, docs/adr/0007-membership-access-booking.md, docs/adr/0022-member-session-pending-booking-and-participant-registration.md
code_modules:
---

# Member Session Access

> Historical approved contract, superseded by `participation-attendance-visit-diary`, `delivery-occurrence-capacity`, `open-studio-plg`, and ADR 0029. Regular Premium Booking, weekly Explore claims, and old Experience/access semantics are not greenfield implementation authority. `implementation_status: NOT_STARTED` is unchanged.

## Intent

Define canonical access decisions and participant/lifecycle boundaries for physical Sessions surfaced to authenticated members while keeping Session family, eligibility, age fit, Booking, Registration, confirmation, capacity, cancellation, and Attendance distinct.

The governing doctrine is:

> Session family != access decision != age-fit decision != Booking != Registration != Confirmation != Attendance.

This feature owns the authenticated member access/participant contract. Piner Explore consumes it; Piner does not own these invariants.

## Boundary

Member Session Access owns:

- authenticated-member Session access evaluation;
- member-facing Session family/access projection;
- current-Student Booking request lifecycle;
- active-Booking/weekly-claim access constraints where applicable;
- age-fit warning/acknowledgement evidence;
- branch to canonical pre-canonical Registration when another child/participant is intentionally registered;
- member and staff authorization boundaries for these actions;
- the canonical operational contract consumed by TOS Booking Management.

It does **not** own:

- Session scheduling/materialization itself;
- canonical Attendance truth;
- Membership lifecycle provenance;
- Piner card/filter/copy presentation;
- general public Registration funnel UX;
- Journey/Practice/Collection progression;
- pricing/billing.

## Session families

Approved v1 physical experience families:

- `OPEN_STUDIO` -> learner-facing compact label **Khám Phá**;
- `PREMIUM_SESSION` -> learner-facing compact label **Premium**.

These are canonical Session/access-offer family semantics. Learner-facing labels remain presentation/CMS values and are not database identity.

## Current-Student Booking lifecycle

For an authenticated Parent registering the currently authorized Student, the approved future lifecycle is:

`eligibility -> Booking(PENDING) -> CONFIRMED | REJECTED | CANCELLED`

Attendance occurs later and remains separate.

Rules:

- the Parent request creates the canonical Booking directly;
- there is no durable `OpenStudioRequest` entity in front of Booking for the current Student;
- `PENDING` is not confirmation;
- Booking is never physically deleted because it was rejected/cancelled;
- cancellation preserves actor/time/reason provenance;
- Parent may cancel the authorized Student's cancellable future Booking;
- Staff confirm/reject/cancel uses TOS authorization;
- Attendance is never inferred from confirmation.

This supersedes ADR 0007 only for the direct-confirm timing of the governed member-request flow. ADR 0007 remains authoritative for its unaffected Membership/Access/Explore-week semantics.

## Capacity while pending

A pending Booking may hold one seat through a temporary active capacity hold.

At confirmation:

- Core atomically validates/reacquires/commits capacity as required;
- if capacity cannot be secured, confirmation does not partially succeed;
- any weekly claim that begins at confirmation is committed in the same correctness-sensitive boundary.

Rejected, cancelled, or operationally expired pending Bookings release their active capacity hold.

Final-seat races remain database-authoritative under the existing Session capacity doctrine. Frontend availability is advisory only.

Pending-hold expiry is an operational/configuration concern, not a learner entitlement.

## Weekly Explore claim versus active Booking guard

These are separate business constraints.

Approved semantics:

- a pending Booking does **not** consume the confirmed weekly Explore claim;
- weekly Explore claim is acquired at **Staff confirmation** where the applicable access route consumes it;
- a separate database-authoritative active-Booking guard prevents disallowed multiple simultaneous pending/confirmed Explore Bookings for access classes where that rule applies;
- active Experience may intentionally create multiple Bookings in the weekly window, subject to capacity, schedule conflicts, and other applicable constraints;
- cancellation before Session start releases claim/capacity according to approved policy;
- `NO_SHOW` retains the weekly claim where the applicable Explore policy says so.

The active-Booking guard and weekly claim must not be collapsed into one frontend counter.

## Member access matrix

### Active Experience

Active Experience may register both physical families when otherwise eligible:

- `OPEN_STUDIO` / Khám Phá — bookable;
- `PREMIUM_SESSION` / Premium — bookable;
- multiple member Bookings in the same weekly window may be allowed under Experience policy;
- capacity, schedule conflict, confirmation, cancellation, and Attendance rules still apply.

This is a feature-specific benefit of Experience. It does not redefine the generic Membership learning-access class.

### Active paid Premium

Approved v1 projection:

- Khám Phá may be booked under the applicable Explore eligibility/active-Booking rules;
- Premium Session remains visible to Piner but is **not bookable**;
- current paid-Premium Journey/history remains unaffected.

### Paused paid Premium

Pause uses the same physical-access projection as ended Premium for v1:

- Khám Phá may remain available when canonical eligibility permits;
- Premium Session remains locked/not bookable;
- historical Membership/Journey state is not rewritten.

### Experience ended / paid Premium ended

- Khám Phá may remain available when canonical Explore eligibility permits;
- Premium Session remains locked/not bookable;
- distinct Membership provenance remains owned by `membership-continuity`.

### Never-Premium authenticated member context

- Khám Phá may be available under canonical Explore eligibility;
- Premium Session remains locked/not bookable;
- Piner may show the Premium family for discovery without granting access.

## Age-fit metadata and acknowledgement

Physical Session/access offers may expose canonical target-age metadata.

Age fit is a product safety/context decision. It is distinct from access eligibility, capacity, and participant identity.

### Active Experience — current Student mismatch

If the authorized current Student is outside the target age for an Open Studio Session:

- show a clear warning;
- require explicit Parent acknowledgement;
- allow the current Student Booking flow to continue during active Experience;
- preserve auditable acknowledgement evidence;
- acknowledgement does not change Student birth/profile data and does not claim pedagogical fit.

### Paid / Paused / Ended / Never-Premium — different child branch

When the current Student does not fit target age, an authenticated Parent may intentionally register a different child/sibling instead.

This branch is approved for:

- active paid Premium;
- paused Premium;
- ended Experience;
- ended paid Premium;
- never-Premium authenticated member context.

The branch must:

1. state that the current Student does not fit the target age;
2. require explicit acknowledgement that another child will attend;
3. collect at minimum participant name and age;
4. create a durable **pre-canonical Registration** for that participant;
5. preserve authenticated-member-origin provenance where technically useful;
6. **not** create or mutate a Booking for the currently authorized Student;
7. **not** auto-create guardianship, Student identity, or canonical relationship for the new participant.

The other participant remains pre-canonical until the normal Registration/Attendance/identity-promotion rules apply.

This reuses/evolves the canonical Registration boundary rather than introducing a Piner-only sibling entity.

## Registration versus Booking

Registration and Booking remain different concepts:

- **Booking** — canonical reservation for an already canonical Student;
- **Registration** — pre-canonical one-participant intake that may later contribute to identity promotion after trusted Attendance/identity resolution.

Authenticated member origin does not magically make the different child an authorized Student.

Current Registration capacity/confirmation/Attendance semantics remain applicable unless a later approved Registration feature explicitly changes them.

## Member authorization

### Current Student

Reads/create/cancel require:

`valid member session -> canonical Parent -> currently authorized Student -> Session/access decision -> Booking action`

Caller-supplied Student/Booking/Session IDs never prove ownership.

### Other child Registration

The authenticated Parent may initiate the approved other-child Registration branch, but the new participant is not treated as an authorized Student. Private canonical Student data must not be inferred or exposed from name/age matching.

## TOS Access Control

Approved staff permission keys:

- `session.booking.view`
- `session.booking.confirm`
- `session.booking.reject`
- `session.booking.cancel`
- `session.registration.view`
- `session.registration.confirm`
- `session.registration.cancel`

Approved valid scopes for all seven keys:

`GLOBAL | CENTER | PATH | RUNNING_CLASS`

The target Session/Booking/Registration must resolve canonically inside the assignment scope.

`session.attendance.submit` remains a separate capability/action because confirmation is not Attendance.

Rules:

- role/job-title names never authorize these actions;
- UI visibility is not enforcement;
- backend authorization uses canonical User + Permission + Scope + Context;
- direct API invocation without required authorization is denied;
- staff cancellation/rejection/confirmation actor provenance is audited.

## TOS Booking Management v1

TOS provides the operational workspace for staff to process the canonical Booking and Registration lifecycles owned by this feature.

Doctrine:

> TOS manages canonical Booking/Registration through Core commands; it never becomes a second Booking database or a source of eligibility/capacity truth.

### Workspace boundary

The v1 workspace has two explicitly separate operational queues:

1. **Bookings** — canonical Bookings for already-canonical Students, including Piner-created `PENDING` requests.
2. **Registrations** — pre-canonical participant Registrations, including authenticated-member other-child/sibling flows.

The two queues may live in one TOS workspace, but they must not be merged into one entity/state machine or silently converted into each other.

TOS may show derived counts/badges such as pending items. Such counts are projections of canonical Core state, not a local pass/request ledger.

### Booking queue read model

A Booking row/detail projection should provide enough operational context to make a safe decision without exposing unrelated learner/private state.

Minimum v1 fields:

- Booking identity;
- Booking status: `PENDING | CONFIRMED | REJECTED | CANCELLED`;
- Student display identity;
- Parent/member display identity when relevant to the request;
- Session identity/title and Session family;
- Session start date/time using canonical PINO-local projection;
- Center;
- Path and RunningClass when applicable;
- request-created time;
- current capacity/hold decision summary from Core;
- current access-decision summary from Core;
- age-fit warning/acknowledgement indicator when applicable;
- request source/provenance, including Piner when applicable;
- most recent lifecycle transition actor/time/reason where applicable.

Contact data is operationally useful but privacy-sensitive. List views should minimize/mask phone data by default; detailed contact projection is shown only where current access/privacy rules permit it.

### Default operational ordering and filters

The default Booking queue is action-oriented:

- actionable `PENDING` items are prioritized;
- among pending items, earlier Session start comes first;
- within the same Session start, older requests come first.

V1 filters should support:

- Booking status;
- Session date/date range;
- Session family;
- Center;
- Path;
- RunningClass where applicable;
- request source/provenance.

Search may resolve Student/Parent identity and operational contact lookup through canonical backend search. Search input must not cause TOS to expose another learner/Parent outside the staff actor's authorized scope.

### Booking detail

Booking detail should provide an operationally useful timeline rather than a raw database/audit dump.

It may include:

- original member request context;
- Session/capacity projection;
- access decision and lock/conflict explanation;
- age-fit acknowledgement evidence where relevant;
- lifecycle events such as created, confirmed, rejected, cancelled;
- actor/time/reason for material staff transitions.

It must not expose OTP/session secrets, unrelated sibling state, unrestricted internal audit payloads, or staff-only data from other domains without separate authorization.

### Staff actions

V1 Booking actions are:

- **View**;
- **Confirm** a `PENDING` Booking;
- **Reject** a `PENDING` Booking;
- **Cancel** a cancellable Booking.

Every action calls the owning Core command and re-authorizes/re-validates at command time.

#### Confirm

Confirm must re-evaluate canonical transition preconditions, including the relevant capacity/hold, active-Booking guard, weekly claim, Session bookability, and current member/resource context.

A green/available row in TOS is not authority to confirm if canonical state changed since the list was loaded.

If confirmation fails because capacity/access/claim/state changed, TOS shows the stable Core failure and refreshes the affected item; it does not force a local override.

#### Reject

Staff rejection requires a reason suitable for operational support/audit and preserves the Booking as durable `REJECTED` history.

Reject does not delete the Booking and does not create Attendance.

#### Cancel

Staff cancellation requires a reason and preserves actor/time/provenance. Parent-origin cancellation remains distinguishable from Staff-origin cancellation.

Cancellation effects on capacity/claim/guard are decided by Core policy and must not be manually reconstructed in the UI.

### No bulk mutation in v1

Bulk confirm/reject/cancel is intentionally excluded from v1.

Each material lifecycle command may involve different capacity, weekly-claim, access, Session, and concurrency conditions. TOS may support efficient queue navigation, but each mutation is independently authorized and committed by Core.

A future bulk workflow requires a separately governed atomic/partial-failure contract rather than looping client-side mutations and pretending they are one operation.

### No silent reassignment/editing

Booking Management v1 does not edit a Booking into a different Student or Session and does not rewrite the participant identity.

If the booked participant/session is wrong, the normal v1 operational correction is to cancel/reject with provenance and use the correct owning flow. A future privileged correction feature may define safer reassignment semantics if needed.

### Registration queue

The Registration queue remains visibly different from Booking because the participant is pre-canonical.

Minimum v1 operational context includes:

- Registration identity/status;
- participant name and age/birth information available to the Registration contract;
- originating Parent/member context when the Registration came from an authenticated other-child flow;
- target Session;
- request-created time;
- source/provenance;
- confirmation/cancellation actor/time where applicable.

Staff actions remain the separately authorized Registration actions already defined by this feature. Confirming a Registration does not make the participant a canonical Student; normal Attendance/identity-promotion rules remain authoritative.

### Attendance handoff

Booking Management may link/navigate to the owning Attendance workflow after a Session reaches the relevant operational state, but it does not provide a shortcut that equates Booking confirmation with Attendance.

`session.attendance.submit` remains separately authorized and canonical Attendance remains owned outside the Booking Management UI.

### TOS presentation versus business policy

Queue tabs, column order, compact labels, visual urgency, pagination, and responsive layout are TOS presentation concerns.

The following are **not** presentation concerns and must come from Core:

- Booking lifecycle state;
- eligibility/access decision;
- capacity/hold state;
- weekly claim state;
- active-Booking conflict;
- permitted lifecycle transition;
- final command result.

## Lifecycle and time

The feature preserves distinct times for:

- Session start/end;
- booking-request creation;
- confirmation/rejection/cancellation;
- capacity-hold expiry;
- Explore week boundaries;
- age-warning acknowledgement;
- Attendance occurrence/recording.

PINO-local calendar semantics remain authoritative where the owning policy/ADR defines them, including Explore week behavior.

## Mutation safety and concurrency

Implementation must guarantee:

- idempotent Booking create/confirm/reject/cancel commands;
- race-safe active-Booking guard where applicable;
- confirmation + capacity + weekly claim committed atomically where applicable;
- no duplicate weekly claim from retry;
- no cross-Student Booking mutation;
- no current-Student Booking created through the other-child Registration branch;
- no cross-participant capacity corruption;
- cancellation/rejection releases the correct capacity/guard/claim state without partial success;
- final-seat races remain database-authoritative.

TOS list/detail state may become stale between read and action; command-time Core validation is authoritative and UI refresh after a material transition/conflict is required.

## Audit and provenance

Material events include:

- member Booking(PENDING) created;
- Booking confirmed;
- Booking rejected;
- Booking cancelled with actor provenance;
- age mismatch shown/acknowledged where continuation depends on acknowledgement;
- other-child Registration created from authenticated member context;
- Staff Registration confirm/cancel;
- policy-relevant access decision snapshot where required for support/audit.

TOS Booking Management consumes a safe operational timeline/projection of this provenance; it does not replace canonical audit storage with frontend history.

Audit must not store OTP/session secrets or unnecessary child personal data.

## Policy/configuration classification

### Invariants

- Session family/access decision/age fit/Booking/Registration/confirmation/Attendance remain separate;
- current-Student request creates Booking directly in `PENDING`;
- different-child branch creates Registration, never current-Student Booking;
- member authorization never comes from caller-supplied IDs;
- cancellation/rejection preserve durable history;
- TOS Booking Management is an operational projection/control surface over canonical Core state, not a competing state store.

### Member Session Access policy

- Experience can book both families;
- paid/paused/ended/never-Premium cannot book Premium Session in v1;
- weekly claim starts at Staff confirmation for the governed flow;
- applicable active-Booking guard is separate from weekly claim;
- age-fit continuation/other-child branch behavior.

### Session/capacity policy

Capacity truth and final-seat admission remain owned by Session/delivery architecture.

### Operational configuration

Pending capacity-hold expiry may be operationally configurable but is not learner entitlement.

### Presentation

`Khám Phá`, `Premium`, warning/CTA wording, Piner card treatment, and TOS queue/column visual treatment remain presentation concerns.

## Errors and observability

Stable failure concepts must cover:

- unauthorized Student/Booking;
- access locked/not eligible;
- age acknowledgement required;
- active-Booking conflict;
- weekly claim conflict;
- Session full/capacity unavailable;
- stale/invalid Booking transition;
- Registration participant validation failure;
- Session no longer bookable;
- dependency unavailable.

TOS must map command conflicts/denials to actionable staff messages without hiding the stable Core error identity or fabricating a successful local transition.

Errors must remain machine-stable while learner/Parent and staff-facing copy can be localized/configured separately.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. Core owns authenticated member Session-access decisions and preserves canonical Session, Booking, Registration and participant identities as distinct concepts; Piner and TOS only consume governed projections/actions.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. Current-Student member actions require member session + Parent→Student/resource authorization; staff Booking/Registration mutations use the approved canonical TOS permissions/scopes/context, and the other-child Registration remains pre-canonical.

### F3. Lifecycle and Time

COMPLETE. Booking `PENDING`/confirmation/rejection/cancellation, Session time, capacity-hold expiry, Explore-week boundaries, age acknowledgement and Attendance occurrence/record time remain separate; TOS queue timing is projection only.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE in product contract. Booking commands, active-Booking guard, confirmation+capacity+weekly-claim atomicity, duplicate claims, cross-Student/participant safety and final-seat races require database-authoritative enforcement; TOS never trusts stale list state as mutation authority.

### F5. Audit and Change Provenance

COMPLETE. Pending creation, confirmation/rejection/cancellation, age acknowledgement, authenticated-origin other-child Registration and staff Registration transitions retain actor/source/time/reason provenance; TOS consumes a safe timeline rather than replacing canonical audit.

### F6. Policy, Configuration, and Decision Ownership

COMPLETE. Cross-concept invariants, Member Session Access policy, Session/capacity policy, pending-hold operational configuration, Piner presentation, and TOS operational presentation are explicitly separated.

### F7. Errors, Observability, and Operational Failure

COMPLETE in product contract. Stable authorization, eligibility, acknowledgement, active-Booking/weekly-claim, capacity, transition, participant-validation, bookability and dependency failure classes are required independently from configurable learner/staff copy; TOS command conflicts must surface rather than be locally overridden.

## Acceptance Criteria

- Authenticated current-Student requests create `Booking(PENDING)`, not immediate confirmation.
- Staff confirmation/rejection is explicit and server-authorized.
- Pending Booking does not consume the weekly Explore claim.
- Weekly claim is acquired at confirmation where applicable.
- Active-Booking guard and weekly claim remain separate constraints.
- Experience can book both Khám Phá and Premium Session under v1.
- Paid/Paused/Ended/Never-Premium cannot book Premium Session under v1 but may see it locked.
- Paused/ended access may still use eligible Khám Phá without changing historical Journey state.
- Experience age mismatch may continue for the current Student only after auditable acknowledgement.
- Paid/Paused/Ended/Never-Premium age mismatch may create canonical pre-canonical Registration for another child.
- The other-child branch never creates/mutates the current Student Booking and never auto-creates guardianship/Student identity.
- Parent and Staff cancellation/rejection preserve durable provenance.
- Booking confirmation remains distinct from Attendance.
- Staff operations use the approved permission keys/scopes.
- TOS has a canonical Booking queue for Student Bookings and a separate Registration queue for pre-canonical participants.
- TOS pending queue prioritizes actionable requests by Session urgency while preserving deterministic ordering.
- TOS Confirm/Reject/Cancel always execute owning Core commands and revalidate server-side at command time.
- TOS does not offer bulk lifecycle mutation in v1.
- TOS does not silently reassign a Booking to another Student/Session.
- TOS Booking Management never equates Booking confirmation with Attendance.
- Piner/TOS presentation never becomes the access/capacity source of truth.

## Non-goals

- final Piner Explore card/filter UI;
- final pixel-level TOS Booking Management design;
- public acquisition/landing-page Registration UX;
- pricing/payment;
- Session scheduling authoring;
- Attendance implementation redesign;
- bulk Booking lifecycle mutation;
- arbitrary Booking reassignment between Student/Session;
- automatically linking a sibling Registration to a canonical Student before normal trusted identity resolution.

## Technical Readiness

Approved but not handoff-ready.

A future technical handoff must map the approved contract onto current-main Session/access-offer/Booking/Registration/capacity persistence, define Booking state migration, active-Booking uniqueness/guard, confirmation transaction, weekly-claim transition, authenticated-member Registration provenance, age metadata/evidence, member/TOS APIs, command idempotency, audit events, stable errors, TOS queue/detail read models, query/filter/search contracts, and regression tests.

Do not cherry-pick legacy ADR 0015 or branch persistence wholesale.

## Related

- `membership-continuity.md`
- `member-authentication.md`
- `../current/registration-attendance.md`
- `../current/membership-access-booking.md`
- `../current/session-management.md`
- `../../adr/0006-open-studio-delivery.md`
- `../../adr/0007-membership-access-booking.md`
- `../../adr/0022-member-session-pending-booking-and-participant-registration.md`
- `../intakes/piner-cluster-issue-12-2026-08-18.md`
