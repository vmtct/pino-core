---
title: Open Studio Universal PLG
feature_id: open-studio-plg
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved greenfield universal Open Studio PLG, Pass, guest, and eligibility contract
surfaces: pino-core, piner, pino-web, pino-team-os
related_adrs: docs/adr/0029-learner-delivery-greenfield-ontology.md, docs/adr/0030-piano-member-content-and-delivery-topology.md, docs/adr/0039-child-open-studio-and-toppi-acquisition-boundary.md
code_modules:
---

# Open Studio Universal PLG

## Intent

Define Open Studio as PINO's universal child-learner product-led growth surface across the learner/family lifecycle without inheriting the current mock Explore, Trial, premium-home, or session-access-offer model.

Doctrine:

> Open Studio creates governed discovery for child learners with Guardian context across FREE, PREMIUM, and SPECIALTY; it is not the Free product layer, it never replaces regular Enrollment-driven learning, and it does not serve adult/Afterwork acquisition.

Audience invariant: Open Studio serves a child Student with canonical Guardian context, or a bounded pre-canonical child guest/sibling Registration that may later establish canonical Student/Guardian relationships. Adult participants and Afterwork are outside this feature.

## Boundary

This feature owns Open Studio experience classification, Open Studio Pass entitlement classes and movements/availability, intended-participant and sponsorship rules, PLG eligibility/access decisions, Specialty exposure linkage, and the Open Studio-specific participation contract consumed by public/member/staff surfaces.

It consumes House Membership, Subscription/Specialty relationships, Path, projected/materialized delivery, discretionary Booking/Registration, participation basis, Attendance, capacity, age/fit, Policy Center, and campaign context from owning domains.

It does not own regular Premium learning, Subscription Service Units, money/credit, general Session lifecycle, canonical Student/Parent identity, Attendance status, curriculum progression, application presentation/CMS, adult participant acquisition, or Afterwork booking/payment semantics. Toppi child discovery may consume this capability through an approved bounded integration; canonical Toppi Enrollment remains owned by TPP-ENR.

## Product depth and experience types

PINO product depth is:

`FREE -> PREMIUM -> SPECIALTY`

These are product-depth relationships, not exclusive Student types. Open Studio experience types are:

- `KHAM_PHA`;
- `CAO_CAP`;
- `CHUYEN_DE`.

`CAO_CAP` exposes a real structured Premium-level learning experience. A `CHUYEN_DE` experience resolves the actual Specialty Module through its Listing Syllabus so eligibility, follow-up, and PLG analytics explain what was experienced.

Regular enrolled Premium Session participation remains `RECURRING` through Enrollment and does not use Open Studio Booking or Pass.

## Universal lifecycle use

### Free House Member

May use Open Studio for initial conversion and, under effective Policy, receive exposure to all three experience types. Direct `CAO_CAP` or `CHUYEN_DE` exposure may lead to a Standard Subscription plus Specialty bundle without requiring an invented Trial stage.

### Premium subscribed Student

May continue using Open Studio for another age-compatible Path, sibling discovery, Specialty within the current Path, and cross-sell/upsell. Existing regular learning remains Enrollment-driven.

### Specialty participant

May continue using Open Studio for other Specialties, other Paths, sibling/family discovery, and retention at the deepest learning layer.

## Open Studio Pass

`OpenStudioPass` is the canonical entitlement name. “Free Pass” may be UI/business wording.

An Open Studio Pass is not:

- a Subscription Service Unit;
- money or credit;
- a Booking;
- a Session.

Default policy concept: each House Member receives one monthly Path-scoped Open Studio Pass per Path. Quantity, issue cadence, expiry, carry behavior, eligible experience types, and consumption/release conditions are effective Policy, not hard-coded ontology.

Pass existence alone never guarantees participation. Eligibility combines:

- House Membership;
- Pass availability/class and intended participant;
- current Path, Subscription, and Specialty relationships;
- Open Studio experience type and actual Specialty linkage where applicable;
- age/fit and intended-participant evidence;
- projected/materialized hard capacity;
- effective Policy and campaign context.

The Pass domain must retain issue/ownership/sponsorship, Path scope, class, effective/expiry, consumption/release, policy/version, and participation linkage provenance. Technical readiness determines whether append-only movements or another bounded entitlement history best enforces this without treating Pass as currency.

## Bring-a-Friend and siblings

Bring-a-Friend is a distinct Open Studio Pass class:

- owned/sponsored by an existing House Member;
- cross-Path;
- intended for a new guest;
- may allow `KHAM_PHA`, `CAO_CAP`, or `CHUYEN_DE` under Policy.

The guest remains Registration/pre-canonical until qualifying Attendance invokes the canonical Session-context promotion branch. `HOUSE_PATH` promotes Student/Guardian/Free House Membership; separately approved `OPEN_STUDIO_DISCOVERY` promotes shared Student/Guardian only and must not create House Membership. Sponsorship does not establish guardianship or authenticated Student authorization.

Sibling participation uses Registration for the actual sibling. It must not reuse or mutate the current Student identity merely because the Parent is authenticated.

## Participation and capacity

- Open Studio participation uses discretionary Booking for an already authorized Student or Registration for a pre-canonical guest/sibling.
- Its participation basis is `EXPLORE` with Open Studio experience/Pass/campaign provenance; more specific technical subtyping must not pollute Attendance status.
- Pass reservation/consumption, participation confirmation, and temporary capacity admission must be transactionally consistent where applicable.
- A temporary dated seat never sells or releases another Student's recurring Enrollment seat.
- Hard capacity is authoritative. Pass availability or eligibility cannot bypass `HARD_BLOCKED`.
- Booking confirmation/check-in does not create House Membership; qualifying Attendance may invoke the canonical persisted-Session-context promotion contract. Only `HOUSE_PATH` promotion may create Free House Membership; `OPEN_STUDIO_DISCOVERY` may not.

## Legacy exclusion

The following are mock prototype concepts and are not semantic predecessors:

- `weekly_explore_claims`;
- `free_explore`;
- `premium_explore`;
- `premium_home` / `premium_home_path`;
- `trial_premium`;
- legacy `session_access_offers`;
- the old Open Studio Session/access-offer ontology.

No compatibility mapping, quota carry, Trial conversion, or historical authority is inferred from them.

## Access and trust

- Public acquisition may create only bounded Registration/pre-canonical state and public-safe opportunity/eligibility responses.
- Parent/member Open Studio reads/actions require member authentication and Guardian authorization for an existing Student; sibling/guest uses Registration.
- Staff Pass/Registration/Booking/exception operations require Access Control Permission + Scope + Context.
- Founder changes Policy through Policy Center authority; campaign content/config cannot grant access by itself.
- Eligibility and Pass state are server-side. Client counters, visible CTAs, phone/name matching, or possession of IDs never authorize participation.

Exact staff authority uses `open_studio.manage` and `session.participation.manage`; learner context uses `student.profile.view`; typed Policy writes use `learning.policy.manage @ GLOBAL`. Public acquisition uses bounded typed Policy controls, rate/abuse infrastructure, opaque idempotency, and no identity promotion before qualifying Attendance.

## Lifecycle and time

- A Pass issue row is durable entitlement history. Current availability/expiry is derived from its effective interval, Policy period, and claim history. Claims/settlements use exactly `RESERVED | CONSUMED | RELEASED`; revocation/cancellation is explicit provenance rather than destructive deletion or a cron-driven expiry mutation.
- Issue cadence, monthly boundary, expiry/carry, and eligibility use Center/House-local effective Policy time.
- Registration/Booking/Session/Attendance retain their owning lifecycles and timestamps.
- Eligibility is evaluated for the intended participant and dated occurrence using the policy/version effective at the canonical decision point.
- Later Subscription/Specialty changes do not rewrite historical Open Studio exposure/participation provenance.

## Mutation safety and concurrency

Implementation must guarantee:

- idempotent Pass issue/reserve/consume/release commands;
- no duplicate monthly issuance for the same policy identity/period/owner/Path/class;
- one Pass cannot be concurrently consumed twice;
- intended participant/sponsor/Path/class constraints are validated inside the transaction boundary;
- Pass, Booking/Registration, capacity, participation decision, command receipt, and required audit cannot partially diverge;
- final hard-capacity admission is database-authoritative;
- sibling/guest flow cannot mutate the sponsoring/current Student;
- qualifying promotion happens at most once from trusted Attendance;
- campaign/Policy changes do not retroactively rewrite settled exposure.

Generic command receipts remain shared infrastructure and must be decoupled from the legacy Registration-specific trigger during the future runtime rebase.

## Audit and provenance

Material events include Pass issue/reserve/consume/release/expiry/revocation where material, Bring-a-Friend sponsorship, eligibility/access decision where needed, Booking/Registration lifecycle through owning features, Specialty exposure, exception authorization, and qualifying identity promotion; House Membership promotion is recorded only for the `HOUSE_PATH` branch.

Audit/provenance records actor/system source, owner/sponsor/intended participant reference, House/Path where applicable, experience/Specialty, Pass class where applicable, occurrence/Session, Policy/campaign version, capacity/commercial consequence, effective and record time, reason, and correlation ID. Public/member projections exclude unnecessary guest/child and internal policy data.

## Policy and configuration classification

### `INVARIANT`

- Open Studio is universal PLG, not the Free tier;
- experience types are KHAM_PHA/CAO_CAP/CHUYEN_DE;
- Pass is not unit, money, Booking, or Session;
- regular Premium is Enrollment-driven and not Open Studio Booking;
- sibling/guest uses Registration and cannot fake Student identity;
- legacy Explore/Trial/access-offer concepts have no semantic continuity.

### `POLICY`

- Pass quantity, cadence, Path scope rules, expiry/carry, reserve/consume/release behavior;
- experience eligibility by House Membership, product relationships, age/fit, Path/Specialty, campaign, and intended participant;
- Bring-a-Friend allowances and sponsorship limits;
- direct Premium/Specialty exposure and conversion rules;
- temporary dated-space admission below hard capacity.

Open Studio owns payload validation, target semantics, composition, effective-time resolution, decision explanation, and impact preview supplied through Policy Center.

### `OPERATIONAL_DECISION`

Registration/Booking decisions, authorized exception, campaign selection within Policy, and dated operational handling.

### `DEPLOYMENT_CONFIG`

Bindings, secrets, endpoints, rate-limit infrastructure, and environment identity. Pass quantity/cadence is never deployment config.

## Errors and observability

Stable failures include unauthenticated/unauthorized participant, invalid sponsor/guest relationship, Pass unavailable/reserved/expired/already consumed, Path/class mismatch, experience ineligible, age/fit denial, hard capacity blocked, duplicate issuance, stale eligibility/policy version, Registration/Booking conflict, promotion conflict, policy unavailable, and dependency unavailable.

Operational metrics should cover opportunity/eligibility decisions, Pass issuance/consumption/release, experience and Specialty exposure, capacity denial, conversion, duplicate suppression, and dependency failures without exposing child/guest PII. Public responses remain bounded and rate/abuse protected; diagnostics retain correlation IDs privately.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. Open Studio owns Pass and PLG eligibility/exposure facts; canonical Student/Parent/House Membership/Subscription/Specialty/Path where applicable/Session/Booking/Registration/Attendance/capacity/Policy remain owning-domain references.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. Public, authenticated Parent, staff, and Founder policy boundaries are separated; intended participant and guest/sibling protections are explicit. Exact permissions and bounded public anti-abuse controls are materialized in the shared plan and handoff.

### F3. Lifecycle and Time

COMPLETE. Pass issue/availability/reservation/settlement/expiry, dated eligibility, occurrence participation, and historical exposure use explicit effective/record/Center-local time.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE at product-contract level. Issuance uniqueness, single consumption, participant/sponsor validation, capacity, cross-domain atomicity, retries, and promotion invariants are defined.

### F5. Audit and Change Provenance

COMPLETE. Pass, sponsorship, eligibility, exposure, exception, participation, and promotion retain bounded actor/participant/Path/experience/policy/time provenance.

### F6. Policy, Configuration, and Decision Ownership

COMPLETE. Stable PLG ontology, domain-owned effective Policy, operational decisions, campaigns, and deployment config are separated.

### F7. Errors, Observability, and Operational Failure

COMPLETE at product-contract level. Stable failures, metrics, privacy/redaction, anti-abuse, correlation, and safe dependency behavior are defined.

## Acceptance criteria

- Free, Premium, and Specialty learners can receive governed Open Studio opportunities;
- all three experience types retain distinct semantics and Specialty linkage where applicable;
- regular Premium never uses Open Studio Booking;
- Pass remains distinct from units, money, Booking, and Session;
- default monthly Path-scoped Pass remains Policy rather than hard-coded schema truth;
- Pass alone never bypasses participant fit, product context, policy, or hard capacity;
- Bring-a-Friend retains sponsor/guest provenance;
- sibling/guest uses Registration and may promote only after qualifying Attendance;
- legacy Explore claims/offers/Trial semantics are not mapped forward;
- retries/concurrency cannot duplicate issuance, consumption, capacity, or promotion.

## Non-goals

- final pricing/checkout or campaign-content UX;
- adult/Afterwork acquisition, booking, payment, or identity lifecycle;
- canonical Toppi Enrollment/Level/Service Unit semantics;
- regular Premium learning implementation;
- detailed Specialty product ontology beyond required linkage;
- generic entitlement/currency platform;
- runtime persistence/migration;
- application visual design.

## Supersession and greenfield authority

This target supersedes `public-open-studio-acquisition`, `piner-explore`, and `open-studio-current` where they encode weekly claims, Trial/Experience access, current premium-home semantics, or old access offers. Unaffected Piner presentation and member-authentication rules remain valid only when reconciled to this feature.

Current mock Open Studio and learner/delivery rows may be erased in the later approved rebase. Audit/platform, command receipt, media, Access, Workforce, Center, Operating Cycle, and Policy infrastructure remain preserved.

## Technical readiness

`LOCAL_INTEGRATED`. Core now implements governed Listing, Pass, claim/admission/settlement, public acquisition, Parent command authority, sponsor/participant provenance, Booking/Registration/capacity transactions, permissions, four typed Policy streams, errors/audit, transports, and tests. Turnstile/rate/cost-abuse controls, application presentation, remote migration execution, staging, and production remain separate pre-production work.

## Technical materialization amendments

- `OpenStudioListing` always references one canonical Delivery Session. Existing `HOUSE_PATH` listings retain the current legacy `syllabus_id`/Path compatibility rule. A separately approved `OPEN_STUDIO_DISCOVERY` listing uses a Session whose exact shared `learning_syllabus_version_id` is already bound by Delivery; for that mode legacy `syllabus_id` is null and the Listing must not invent or duplicate a House Path/Syllabus reference. Open Studio resolves the exact shared version through `PLT-SYLLABUS` and validates the intended discovery owner before publish. House Path-scoped Pass/member opportunity semantics remain `HOUSE_PATH`-only unless a later explicit policy/product decision broadens them; cold public Registration remains the default Toppi discovery acquisition route.
- `CHUYEN_DE` requires Syllabus to resolve Specialty Module through Piano repertoire or direct non-repertoire linkage.
- Pass classes are exactly `MONTHLY_PATH | BRING_A_FRIEND`. Owner/sponsor and intended participant are distinct.
- Cold public acquisition creates Registration and capacity reservation only; it creates no fake Member or Pass before qualifying Attendance.
- An active same-Path Subscription cannot use a Monthly Path Pass as a free loophole into extra regular `CAO_CAP`; flexibility uses Advance Unit, Occurrence Swap, Make-up, or Schedule Transfer.
- Valid cancellation before cutoff and PINO rejection/cancellation release a Pass claim; no-show consumes it; hard capacity always wins.
- Exact streams are `open_studio.monthly_path_pass.v1`, `open_studio.bring_a_friend.v1`, `open_studio.public_acquisition.v1`, and `open_studio.cancellation.v1`.

## Related implementation authority

- `docs/features/approved/open-studio-plg-runtime-handoff-v1.md`
- `docs/features/approved/learner-delivery-greenfield-technical-readiness-plan-v1.md`
