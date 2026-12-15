---
title: Recurring Learning Commercial Spine
feature_id: recurring-learning-commercial-spine
feature_kind: FOUNDATION
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved greenfield Student, House Membership, Subscription, Service Unit, Enrollment, and continuity contract
surfaces: pino-core, piner, pino-team-os
related_adrs: docs/adr/0029-learner-delivery-greenfield-ontology.md, docs/adr/0030-piano-member-content-and-delivery-topology.md
code_modules:
---

# Recurring Learning Commercial Spine

## Intent

Define the durable learner/membership and recurring commercial spine for greenfield PINO learning before persistence or runtime implementation.

Doctrine:

> Student identity, House Membership, Subscription, recurring placement, and Service Unit balance are separate canonical facts.

## Boundary

This feature owns Student Profile and guardian-mediated membership promotion, Free House Membership, Path-specific Subscription, weekly cadence, append-only Service Unit movements, recurring Enrollment, Pause, renewal/upgrade continuity, Renewal Grace settlement, extensions, and same-Path schedule flexibility.

It does not own Parent authentication, curriculum progression, dated occurrence resolution, Session lifecycle, discretionary Booking, Attendance, Visit, Classroom Diary, Open Studio Pass, payment/refund accounting, or Policy Center storage.

## Canonical entities and rules

### Identity and House Membership

- `StudentProfile` is canonical learner identity and is not an authenticated User.
- `ParentUser` authenticates as the guardian principal through `member-authentication`; an active Guardian relationship authorizes a Parent to act for a Student.
- `HouseMembership` is durable and Student-owned. `FREE`, `PREMIUM`, and `SPECIALTY` describe product depth/relationships, not mutually exclusive person types.
- Within the House commercial spine (`HOUSE_PATH`), the first qualifying attended learning participation from an eligible Registration may atomically promote/create Student Profile, Guardian relationship, and Free House Membership. A separately approved non-House discovery context may establish shared Student/Guardian truth through PLT-PARTICIPATION without invoking this Membership promotion contract.
- Confirmation, check-in, no-show, or an unqualified Attendance does not create Membership. No automatic Trial exists.

### Subscription and Service Units

A `Subscription` is a Path-specific commercial agreement for a bounded quantity of recurring learning Service Units at a weekly cadence.

`weeklySessionCommitment` is the count of guaranteed recurring placements/cadence. It is not a weekly Booking quota or universal weekly consumption ceiling.

Service Unit rules:

- one unit entitles one qualifying regular Premium Session occurrence for that Subscription/Path;
- units are not money, credit, Open Studio Passes, or transferable universal balance;
- movement kinds are exactly `PURCHASED`, `CARRY_IN`, `SERVICE_GRANT`, and `CONSUME`;
- movements are append-only; no row is instantiated per unit;
- remaining balance is derived from movements;
- normal PRESENT and ABSENT regular occurrences each append `CONSUME -1` exactly once;
- approved Pause and PINO cancellation/non-delivery append no normal consumption;
- MAKE_UP adds no consumption beyond the original qualifying obligation;
- Open Studio and PAID_EXTRA Free Member participation consume no Subscription unit.

### Renewal, change, and completion

- Normal early renewal creates a successor commercial agreement without prematurely superseding the predecessor. Remaining predecessor units are consumed first.
- Mid-term upgrade/downgrade supersedes the predecessor, carries all remaining units using `CARRY_IN`, creates the successor at the new cadence, and creates no monetary prorated credit.
- No automatic cross-Path Service Unit transfer is allowed.
- Projected Completion Date is derived from remaining units, cadence, recurring placement, calendar, Pause, and known exclusions/overrides through the shared occurrence contract.
- Actual Completion Date is historical truth established by qualifying delivery/settlement. A manually entered service end date is not entitlement authority.
- Subscription Extension is explicit and provenance-bearing. Time extension and `SERVICE_GRANT` are different adjustments.

### Enrollment and recurring capacity ownership

- `Enrollment` assigns exactly one Subscription to exactly one Running Class.
- Active/future-effective Enrollment reserves the recurring seat for applicable projected occurrences.
- Active recurring Enrollment count for one Subscription may not exceed `weeklySessionCommitment`.
- A paid Subscription without sufficient Enrollments is `PENDING_PLACEMENT` for the unplaced cadence and has no schedule guarantee for it.
- Pause preserves Subscription, Enrollment, and recurring seat.
- Schedule Transfer is one atomic recurring Enrollment replacement: destination capacity is acquired before the source seat is released.

### Grace and same-Path flexibility

- Renewal Grace is explicit and bounded by effective Policy using occurrence and/or time limits.
- Grace does not move the predecessor completion boundary.
- If a successor is purchased, Grace occurrences settle against successor purchased units while retaining `RENEWAL_GRACE` participation provenance.
- Same-Path flexibility supports `OCCURRENCE_SWAP`, `ADVANCE_UNIT`, `MAKE_UP`, and Schedule Transfer. It does not create generic regular Premium Booking.

## Lifecycle and time

Subscription lifecycle is exactly `DRAFT`, `ACTIVE`, `COMPLETED`, `SUPERSEDED`, and `CANCELLED`. `Pause` is a separate effective-dated overlay. Placement is derived as `PENDING_PLACEMENT`, `PARTIALLY_PLACED`, or `PLACED` from qualifying active/future Enrollment count versus `weeklySessionCommitment`; neither Pause nor placement is a Subscription lifecycle state.

Enrollment is effective-dated and preserves replacement lineage. Subscription Pause has an explicit affected interval and provenance. Service Unit movements have effective occurrence/reference time and recorded time. Renewal Grace and policy decisions snapshot the effective policy/version used.

All local calendar calculations use the canonical Center/House timezone supplied by Center Identity, not client-local time.

## Access and trust

- Parent/member reads and permitted self-service commands require a valid member session, canonical Parent, active Guardian relationship, and target Student authorization.
- Staff commercial, placement, Pause, correction, and transfer operations require canonical Access Control Permission + Scope + Context and deny by default.
- Founder Policy management remains governed by Policy Center permissions.
- Caller-supplied Student, Subscription, Enrollment, Path, or Running Class IDs never prove ownership or scope.
- Public surfaces receive no private commercial balance or guardian graph unless an intentionally public contract explicitly allows it.

Exact permission authority is `membership.subscription.view` and `membership.subscription.manage` for staff commercial/placement operations, `student.profile.view` for bounded learner reads, and `learning.policy.manage @ GLOBAL` for the typed Policy stream. Scope/context must resolve the canonical Student/Center/Path/Running Class. No role/job title or UI route may substitute for them.

## Mutation safety and concurrency

Implementation must protect in one database-authoritative boundary where applicable:

- identity/Guardian/Free House Membership promotion from one qualifying Attendance;
- duplicate prevention for Service Unit source movements;
- derived balance never going below the allowed invariant;
- cadence versus active/future Enrollment count;
- recurring destination capacity acquisition before source release;
- Pause/Grace/renewal/upgrade transition and movement settlement;
- predecessor/successor ordering and carry-in amount;
- exactly-once regular occurrence consumption for PRESENT or ABSENT;
- idempotent retried commands using generic command receipts without domain-specific trigger coupling.

Stale revisions and concurrent placement/renewal commands must fail deterministically rather than partially committing.

## Audit and provenance

Material events include Student/Guardian/Free Membership promotion, Subscription purchase/activation/pause/resume/completion/supersession/cancellation, Service Unit movement, Enrollment placement/transfer/end, Grace authorization/settlement, Extension, and privileged correction.

Audit records actor/system source, canonical target, Path/Subscription context, effective and record time, reason/source identity, policy/version where relevant, before/after material state, and request/correlation identity. State, movement, and required audit must commit atomically. Existing audit rows may retain opaque IDs erased by the later mock-data rebase.

## Policy and configuration classification

### `INVARIANT`

- Student is not User; Parent authentication is separate from Membership.
- Free House Membership persists independently of paid Subscription.
- Service Units are append-only, Path/Subscription-bound, and derived-balance.
- Enrollment owns the recurring seat and may not exceed cadence commitment.
- PRESENT and ABSENT regular delivery consume once; approved Pause/PINO non-delivery do not.
- no automatic Trial or cross-Path unit transfer.

### `POLICY`

- qualifying `HOUSE_PATH` Attendance definition for Free House Membership promotion; non-House discovery promotion cannot create House Membership through this policy;
- Renewal Grace time/occurrence bounds and settlement conditions;
- Pause eligibility/limits and Extension authorization constraints;
- commercial packaging of Specialty with Premium;
- allowed `SERVICE_GRANT` reasons/limits;
- placement and same-Path flexibility constraints not fixed as invariants.

The commercial domain owns payload meaning, validation, effective-time resolution, composition, and impact preview supplied to Policy Center.

### `OPERATIONAL_DECISION`

Placement, Schedule Transfer, approved Pause, explicit Extension, authorized correction, and exceptional grant within Policy.

### `DEPLOYMENT_CONFIG`

D1 bindings, endpoints, secrets, and environment identifiers. No commercial rule belongs in environment variables.

## Errors and observability

Stable failure concepts must cover unauthorized Student/context, permission/scope denial, invalid lifecycle transition, cadence exceeded, placement unavailable, hard capacity blocked, insufficient units, duplicate source movement, stale/concurrent revision, invalid predecessor/successor, cross-Path transfer denied, policy unavailable/invalid, and dependency unavailable.

Logs and audit avoid unnecessary child/guardian PII and commercial sensitive payloads. Correlation IDs join commercial, occurrence, participation, audit, and policy decisions. Projection failure must not fabricate balance, placement, completion, or entitlement.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. Core owns Student Profile, Guardian relationship, House Membership, Subscription, Service Unit movements, and Enrollment canonical IDs; Parent User, Path, Running Class, Attendance, and Policy are referenced through owning contracts.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. Parent operations require member session plus Guardian authorization; staff/Founder operations require server-side Access Control and Policy Center authority. Exact permission keys/surfaces/scopes are materialized in the shared readiness plan and runtime handoff.

### F3. Lifecycle and Time

COMPLETE. Subscription/Enrollment/Pause/Grace/renewal/upgrade/completion concepts, effective time, occurrence time, record time, and Center-local calendar semantics are separated.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE at product-contract level. Promotion, ledger, balance, cadence, capacity acquisition, transfer, renewal, and consumption invariants require transactional/idempotent enforcement; exact persistence is technical readiness.

### F5. Audit and Change Provenance

COMPLETE. Material identity, membership, commercial, ledger, placement, flexibility, and correction actions retain atomic provenance and audit.

### F6. Policy, Configuration, and Decision Ownership

COMPLETE. Invariants, effective Policy, operational placement/adjustment decisions, and deployment config are explicitly separated and domain ownership is assigned.

### F7. Errors, Observability, and Operational Failure

COMPLETE. Stable domain failures, private diagnostics, correlation, redaction, and no-fabrication behavior are defined; exact new error codes and required test/observability gates are materialized in the shared plan and handoff.

## Acceptance criteria

- qualifying first `HOUSE_PATH` Attendance can promote Student/Guardian/Free House Membership without creating Trial; non-House discovery attendance is outside this Membership promotion contract;
- Free Membership survives paid Subscription changes;
- Service Unit balance is append-only-derived with only four movement kinds;
- regular PRESENT and ABSENT consume exactly once under the approved rules;
- Enrollment is recurring placement and cannot exceed cadence commitment;
- Pause preserves placement and suppresses applicable consumption;
- renewal, mid-term change, Grace, Extension, and same-Path flexibility retain explicit provenance;
- projected and actual completion remain distinct;
- no regular Premium Booking or weekly Booking-quota model is introduced.

## Non-goals

- payment/invoice/refund accounting;
- detailed Path curriculum/Journey design;
- occurrence materialization schema;
- discretionary participation and Attendance implementation;
- Open Studio PLG;
- runtime migration or legacy compatibility.

## Supersession and greenfield authority

This target supersedes conflicting behavior in `membership-continuity`, `identity-trial-current`, and `membership-access-booking-current`. Their implementation statuses remain historical/current-state evidence only.

Current learner/delivery D1 rows are Founder-approved mock/dev and may be erased during the later runtime rebase. Preserved platform domains and opaque audit history are not part of that destructive scope.

## Technical readiness

`READY_FOR_IMPLEMENTATION`. The registered runtime handoff and shared technical-readiness plan define module/persistence ownership, exact lifecycle and movement rules, DOB precision, Specialty Entitlement, transaction/idempotency, permissions, Policy payload, errors/audit, destructive migration boundaries, tests, and rollout verification. Runtime remains `NOT_STARTED`.

## Technical materialization amendments

- `house_memberships` is unique by Student and by source Attendance, retaining optional source Registration.
- Registration stores a known birth year and `YEAR_ONLY | YEAR_MONTH | FULL_DATE` precision. Student additionally permits `UNKNOWN` with a null year/month/day so migration never fabricates a fact; `YEAR_ONLY` requires null month/day, `YEAR_MONTH` requires a month and null day, and promotion never downgrades precision.
- Service Unit movement kinds are exactly `PURCHASED | CARRY_IN | SERVICE_GRANT | CONSUME`; `CONSUME = -1`, all positive kinds are greater than zero, and `CARRY_OUT` does not exist.
- `SERVICE_GRANT` is the only V1 service-value extension and requires `SERVICE_RECOVERY | CUSTOMER_ACCOMMODATION | PROMOTIONAL | ADMIN_CORRECTION | OTHER` provenance. Time-only extension is deferred and no service-end field is introduced for it.
- Enrollment has `[effective_from, effective_until_exclusive)`, optional predecessor/successor linkage, and for `FLEXIBLE_STUDIO` the planned entry/duration required by ADR 0030.
- `specialty_entitlements` records narrow grant/revoke history and never owns price, units, or delivery.
- `membership.renewal_grace.v1` is the only new commercial Policy payload in this V1; unapproved Pause/grant/package limits are not invented as editable policy.

## Current Founder-approved amendment - PAP-1100 / PAP-2794 (14 December 2026)

Gate1B of the native Subscription retirement UX was approved against Staging Team SHA 97046423. The general Subscription contract is date-based. The legacy quantity-based completion forecast is superseded: the existing projected-completion read returns CONTRACTUAL with the persisted contractual end date for ACTIVE records, ACTUAL with the original completed timestamp for historically completed records, or UNAVAILABLE for non-active records or unknown contractual end. No remaining units, simulated occurrence, synthetic date, automatic lifecycle transition, or mutable plan inference is returned. Existing transport authorization is unchanged. The retired forecast implementation is retained temporarily as local historical regression evidence until the coordinated Core/Team consumer retirement; it is not used by the candidate runtime route.

Core remains canonical for Subscription identity, Center/Path, lifecycle, contract and audit. This read introduces no writes, permission, policy or schema changes. Sale/participation writer retirement and populated migration validation remain separate implementation steps under PAP-2794/PAP-2796. Keep the current CRM migration contract until the coordinated cutover, preserve existing Bill/Payment snapshots, Note requirement, Specialty Unlock and Open Studio Pass. Production HOLD.

The candidate internal contractual Sale path shares the existing commercial authority, Center proof, pricing CAS and idempotency boundary. For fresh independent Sale it requires a real contract end date, creates the Bill, BillItem, Subscription, original Sale audit and command receipt atomically, and activates only after those facts exist, with no purchased movement or unit audit. Existing legacy replay and currently served legacy writer remain intact until the coordinated migration and compatible Team/CRM cutover. The candidate rejects deferred/no-end new Sale rather than silently fabricating an end or bypassing placement; legacy deferred records remain on their historical contract pending dedicated reconciliation. No public mode flag or route switch is introduced.

Recurring attendance source-only candidate: keep the exact Enrollment, Student, immutable Center, Path, active lifecycle, pause and confirmed swap guards. No unit balance, movement or automatic completion. For this candidate the persisted contractual end is treated as an inclusive local date for fresh recurring attendance; this is an explicit integration-policy assumption to verify against the canonical attendance contract before activation, not a new cap on Diary attribution. The existing API/commit path remains unchanged. The old session_participations CHECK rejects NO_SERVICE_UNIT for recurring attendance, so no runtime switch is admitted. A separate populated migration proof must preserve all existing participation rows and references, attendance/diary links, indices, immutable guards, swap/make-up and Open Studio protections. Other bases and renewal-grace retirement remain open; do not silently reinterpret historical consequences.

The local compatibility rehearsal now covers the complete six-table FK closure for Participation and its dependent Attendance, Diary, Piano and Pinoria evidence. The internal recurring candidate shares the established atomic settlement, Diary, Energy Seed and exact receipt replay path. A historical consumed ABSENT source remains valid for Make-up; a new proved contractual RECURRING ABSENT source is also eligible with the same Center and original Path guards, without a unit movement. Free-event and recursive Make-up sources remain invalid. This is a source-only rehearsal; the exact numbered SQL and other legacy bases remain pending, no public route switched.

Legacy Specialty V1 compatibility candidate: in retired composition do not consult or display an invented source Subscription balance. Preserve independent allocation purchases/claims, permanent grants, existing receipt replays, and exact existing historical movement links. A new V1 purchase requiring sufficient source units or a new coupled claim requiring a new source movement fails explicitly; do not silently relax Specialty pricing/settlement policy or revoke an entitlement. Before cutover, census any existing such outstanding allocations and reconcile their product contract separately if present. Permanent Specialty Unlock V2 (PAP-1491) and Open Studio remain distinct; this source candidate does not change their policy or runtime.

## Related implementation authority

- `docs/features/approved/recurring-learning-commercial-spine-runtime-handoff-v1.md`
- `docs/features/approved/learner-delivery-greenfield-technical-readiness-plan-v1.md`
