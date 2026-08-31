---
title: Workforce Platform Foundations Review
spec_status: PROPOSED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Consolidated foundation review; approved business baselines are recorded, unresolved decisions remain blockers
surfaces: pino-team-os
related_specs:
  - docs/features/proposals/workforce-scheduling.md
  - docs/features/proposals/te-pa-operating-model.md
  - docs/features/proposals/staffing-demand-resolution.md
  - docs/features/approved/tos-access-control.md
---

# Workforce Platform Foundations Review

## Intent

Apply the PINO Platform Foundations Contract to Workforce before runtime implementation begins.

This document does not replace the three existing Workforce proposals. It consolidates their cross-cutting implications, records Founder-confirmed operating decisions, and makes unresolved architecture/product questions visible rather than allowing an implementation agent to infer them during implementation.

## Founder-confirmed operating baseline

The following decisions are treated as approved business inputs for subsequent Workforce design:

- `TE follows the class; TA follows the house.`
- Canonical operating role concepts are PA and TE. `TA` is the staff-facing name for the `PA-ACA` operating function, not a separate canonical role.
- Current daily PA baseline is two responsibilities: `PA-ACA` and `PA-Reception`.
- `PA-Reception` is reception-primary and may float conditionally; it is not guaranteed classroom PA #2.
- Current evening PA shift is one continuous `17:30-21:00` block. Split evening shifts are not part of the current policy.
- The `17:30-21:00` rule is configurable Founder policy / Shift Template, not a timeless domain invariant.
- TE planning is monthly and class/studio-oriented.
- PA/TA planning is weekly and house-shift-oriented.
- Staff availability/request is not the final assignment. Manager finalization is authoritative.
- TE-to-class exact time alignment is a recommendation/scoring concern unless an approved policy explicitly makes it a hard constraint.
- TE absence and `Request TA Support` are distinct events.
- Staff Absence records operational divergence from plan; Workforce does not currently introduce paid/unpaid leave entitlement, annual leave balance, medical proof, or Sick Leave policy semantics.
- Original planned assignment remains historical truth after an absence; resolution records how PINO responded.
- Founder configures staffing rules/policy; Manager assigns real people and resolves daily exceptions.
- `CoverageDemand` is the central bridge from Delivery + Founder Staffing Policy into staffing resolution.
- Little Piner overlapping cohorts may share one Early Years TE where room/capability/capacity policy permits; overlap does not automatically add TA demand.
- PianoHouse coverage follows fixed recurring cohort windows even though enrollment itself is rolling.
- ArtChitect coverage follows the active studio window / expected concurrency rather than one TE demand per learner arrival.

These baselines do not by themselves authorize implementation of the complete Workforce domain. The seven foundation sections below identify what is already sufficiently defined and what remains blocked.

# Platform Foundations Review

## F1. Domain Authority and Canonical Identity

### Canonical authority

When implemented, `pino-core` should own Workforce canonical state. `pino-team-os` is an application surface and must not own alternate staffing truth.

Delivery remains authoritative for `RunningClass` / `Session` operating facts. Workforce consumes Delivery through explicit contracts and must not duplicate class/session schedule truth.

Access Control remains authoritative for `User`, RoleAssignment, permissions, scope, and actor authorization. Workforce owns Staff/workforce entities, not login identity.

### Proposed canonical entities

Expected Workforce-owned entities include:

- `StaffMember`
- `StaffCapability`
- `StaffingPolicy` / `StaffingPolicyVersion`
- `CoverageDemand`
- `CoverageAssignment`
- `TeacherMonthlyCycle`
- `TeacherAvailability` / `TeacherPreference`
- `TeacherCoverageAssignment`
- `ShiftTemplate`
- `PAWeeklyCycle`
- `ShiftOffering`
- `PAShiftRequest`
- `FinalPAShiftAssignment`
- `StaffAbsence`
- `StaffSupportRequest`
- `CoverageException` or equivalent explicit resolution/override record

All canonical IDs use Core opaque UUIDv7 IDs.

### Identity boundaries

- `User != StaffMember`.
- A StaffMember may exist before receiving a TOS User account.
- A User may exist without being a StaffMember, including Founder bootstrap.
- Email, phone, Cloudflare identity subject, Notion ID, staff code, display name, and username are mappings/presentation identifiers only.
- A finalized Staff assignment references canonical `StaffMember`, never an email/username as identity.

### Delivery and Room dependency

CoverageDemand may reference canonical RunningClass/Session IDs but must not query Delivery tables directly from a Workforce persistence adapter.

Room-based demand merging is blocked until Room/facility assignment has a canonical approved source. Current RunningClass code does not canonically own Room, so implementation must not infer room from Path name or UI convention.

### F1 blocker

Before demand compilation that depends on co-location ships, approve one of:

1. canonical Room/facility ownership in Core; or
2. another explicit canonical room-assignment source/contract.

This does not block StaffMember, capability, planning-cycle, request, or assignment foundations that do not depend on room inference.

## F2. Access Control, Actor Context, and Trust Zone

### Trust zone

Workforce is a protected internal/TOS capability. No Workforce mutation is public.

A future narrow public/recruitment intake is a separate trust-zone feature and must not inherit internal Workforce contracts implicitly.

### Approved permission baseline

Administrative planning permissions:

- `workforce.plan.view`
- `workforce.plan.edit`
- `workforce.plan.publish`
- `workforce.assignment.assign`
- `workforce.policy.manage`

Staff self-service permissions:

- `workforce.availability.submit`
- `workforce.preference.submit`
- `workforce.absence.report`
- `workforce.support.request`

### Approved contextual rules

- `workforce.policy.manage` is `GLOBAL`-only in v1.
- `plan.edit` does not imply `plan.publish`.
- Manager access can be scoped by canonical resource context such as CENTER, PATH, or RUNNING_CLASS where the target resolves to that scope.
- Staff self-service requires `principal.staffMemberId == targetStaffMemberId`.
- A TE may request additional TA support for their own affected Session/date while remaining present; the request does not directly assign a TA.
- A Staff member may report their own absence; Manager resolves replacement/coverage through separate authorized actions.
- `PA-Reception` must not be auto-reassigned as classroom coverage merely because a support/absence request exists.

### Server enforcement

Every protected read/mutation must resolve authenticated Access identity -> canonical User -> effective permissions/scopes/context through Core authorization.

TOS route visibility is convenience only and is never an authorization boundary.

### Explicit deny cases

At minimum tests must deny:

- staff submits availability/preference/absence/support request for another StaffMember;
- center-scoped Manager edits/publishes another center's plan;
- actor with `plan.edit` publishes without `plan.publish`;
- actor assigns Staff without `workforce.assignment.assign`;
- non-GLOBAL actor changes staffing policy;
- direct API calls that bypass hidden/disabled UI;
- suspended User performing any protected Workforce operation.

### F2 status

Sufficiently defined to implement once Access Control v1 exists. Workforce runtime should not invent an interim auth model.

## F3. Lifecycle and Time

### Proposed planning lifecycles

Teacher monthly cycle:

`PREPARING -> COLLECTING_INPUT -> MANAGER_REVIEW -> PUBLISHED -> ACTIVE -> CLOSED`

PA weekly cycle:

`PREPARING -> OPEN_FOR_REQUESTS -> REGISTRATION_LOCKED -> MANAGER_REVIEW -> PUBLISHED -> ACTIVE -> CLOSED`

These names are currently proposal-level and must be confirmed as the canonical lifecycle before schema implementation.

### Historical semantics already required

- request/input and final assignment remain distinct facts;
- published schedule is a historical snapshot;
- later policy changes do not rewrite already-published historical plans;
- absence does not mutate away the original assignment;
- support request is not absence;
- policy/config changes that affect demand must be effective-dated/versioned sufficiently to explain prior CoverageDemand;
- recorded time and effective/occurrence time are different concepts.

### Time semantics

Workforce must use explicit local business-time semantics for center operations and Core's time abstraction for deterministic tests.

Each dated entity should distinguish as applicable:

- `createdAt` / recorded time;
- requested or submitted time;
- plan period (month/week);
- effective interval;
- assignment occurrence interval;
- published time;
- absence occurrence interval;
- resolution time.

### F3 blockers

Before implementation-ready status, Founder/architecture review must finalize:

1. exact lifecycle names/transitions and reopening/correction semantics after `PUBLISHED`;
2. cutoff semantics for PA weekly requests;
3. whether monthly TE changes after publish create revisions, exceptions, or a republished plan version;
4. timezone ownership when PINO eventually has multiple centers/timezones.

## F4. Mutation Safety, Idempotency, and Concurrency

### Required invariants

At minimum Workforce must protect:

- one request cannot silently become a final assignment merely through status mutation;
- publishing a cycle produces a stable historical version/snapshot;
- concurrent Manager edits must not silently overwrite each other;
- a Staff Absence cannot erase the underlying planned assignment;
- CoverageDemand provenance must remain tied to the policy/version and delivery source that produced it;
- assignment/resolution must reference valid canonical Staff/capability/coverage targets;
- policy changes cannot retroactively mutate published historical demand/coverage;
- repeated command delivery must not duplicate assignments, absences, support requests, publish effects, or audit events.

### Transaction boundaries

Expected correctness-sensitive mutations include:

- publish monthly/weekly plan;
- assign/reassign coverage;
- resolve absence/support request where multiple records change together;
- staffing policy version activation;
- any mutation whose audit record is required to remain atomic with canonical state.

These must use D1 transactional/constraint mechanisms consistent with existing Core persistence patterns, not JavaScript read/check/write races.

### Idempotency

Write APIs invoked from UI/network retries should use command receipts/idempotency keys where duplicate effects are possible. The requirement is per command, not a generic universal idempotency framework.

### Concurrency behavior

Manager planner mutations should use an explicit stale-write strategy, for example version/revision checks on planning aggregates. Silent last-write-wins is not acceptable for published/assignment-critical state.

### F4 blockers

Before implementation, schema/API design must decide:

- aggregate/version field used for stale-edit detection;
- canonical idempotency contract for publish/assignment/absence/support commands;
- exact atomic boundary between assignment/resolution and audit event persistence.

These are architecture implementation decisions constrained by this contract; they do not require new business semantics from Founder unless UX behavior changes.

## F5. Audit and Change Provenance

### Required privileged audit categories

At minimum stable events should cover:

- `WORKFORCE_PLAN_PUBLISHED`
- `WORKFORCE_ASSIGNMENT_CHANGED`
- `WORKFORCE_POLICY_CHANGED`

Additional recommended events when implemented:

- staffing policy version activated/retired;
- explicit Manager coverage override/degraded-service resolution;
- manual correction of a published plan;
- Staff account/capability changes when those changes materially affect authorization/eligibility to cover demand.

### Domain history versus privileged audit

Availability, preference, absence, and support request records are canonical domain history. They do not automatically need a duplicate privileged audit event merely because they are history.

However, Manager resolution of an absence/support request, publication, assignment override, or policy change is governance-sensitive and should be audited.

### Required metadata

Audit should identify:

- actor User ID or explicit system actor;
- target canonical resource ID/type;
- relevant center/path/class scope context where useful;
- stable event type;
- timestamp;
- reason/override note when the operation requires one;
- before/after or revision identifiers where useful without dumping sensitive payloads.

### Atomicity

Where an audit event is required to prove a privileged state mutation occurred, state + audit should commit inside the same correctness boundary.

### F5 status

Sufficient doctrine exists. Event taxonomy can be finalized during implementation design as long as the required categories above remain covered.

## F6. Policy, Configuration, and Decision Ownership

### Stable domain invariants

Examples of stable invariants:

- TE planning and PA weekly shift planning are distinct planning semantics;
- request/input != final assignment;
- Staff Shift != Student Session;
- absence does not erase plan;
- support request != absence;
- `PA-Reception` is not guaranteed classroom PA capacity;
- Manager assigns people; Founder policy defines staffing rules.

### Founder-configurable policy

Expected Founder policy includes:

- center baseline PA responsibilities/quantity;
- Shift Templates and split-shift allowance;
- Path/capability TE expectations;
- service level (`MINIMUM`, `EXPECTED_PREMIUM`, `PREFERRED_SUPPORT`, `CONDITIONAL_FLOAT` or final approved equivalents);
- demand merge/share rules;
- capacity/concurrency thresholds;
- fallback/degraded-service rules;
- escalation thresholds;
- effective dates/version activation.

### Manager operational decisions

Manager owns:

- actual TE recurring assignments;
- weekly PA assignments;
- replacement coverage;
- support-request resolution;
- explicit operational override within policy-authorized bounds;
- publish action where permission allows.

Manager does not silently edit Founder policy as a scheduling shortcut.

### Current effective policy, not invariant

Current PA evening shift:

`17:30-21:00`, `splitAllowed = false`.

This must be represented as effective policy/template data rather than hard-coded route logic.

### Policy history

CoverageDemand should retain policy-version provenance. Historical published plans must remain explainable after policy changes.

### F6 blockers

Before production demand compiler implementation, finalize:

1. exact policy/version aggregate shape;
2. final service-level enum/naming;
3. whether Manager override requires reason for all deviations or only below-policy/degraded states;
4. how future multi-center policy inheritance/defaults work. V1 may avoid inheritance and require explicit effective policy per applicable scope.

## F7. Errors, Observability, and Operational Failure

### Stable error families

Workforce APIs should expose stable outcomes rather than raw D1/Cloudflare/vendor errors, including concepts such as:

- unauthorized / forbidden;
- invalid lifecycle transition;
- stale plan revision;
- planning cycle locked;
- invalid Staff capability for demand;
- assignment conflict;
- target not found;
- policy version unavailable/invalid;
- idempotency conflict;
- dependency unavailable.

Final codes/names belong to implementation design using the existing structured error foundation.

### Diagnostic boundaries

Client responses must not leak:

- Access tokens/JWTs;
- raw SQL/D1 errors;
- private Staff contact details not required for the operation;
- child/parent information merely because Delivery was used to derive staffing demand;
- raw downstream responses.

### Correlation and investigation

Privileged Workforce mutations should carry/emit a request or correlation ID sufficient to connect:

TOS request -> Core command -> canonical mutation -> audit event -> failure log.

### Operational signals

At minimum observability should surface:

- failed plan publication;
- repeated authorization failures on privileged endpoints;
- demand compilation failures;
- unresolved minimum/expected coverage at operationally relevant times;
- assignment conflicts/stale-write rejection trends;
- dependency failure where Delivery or another required Core contract cannot resolve input.

This does not require a generic enterprise observability platform before Workforce v1. Existing structured errors/logging may be extended minimally.

### F7 status

Doctrine is sufficient; exact metrics/log sink/alert delivery may remain implementation/operations decisions unless they change user behavior.

# Implementation readiness assessment

## Safe to implement after Access Control v1

The following foundations can proceed without further Founder product decisions, subject to normal schema/API review:

- `User != StaffMember` identity boundary;
- StaffMember and StaffCapability foundation;
- protected Workforce permission enforcement;
- self-only availability/preference/absence/support contexts;
- separate request versus assignment persistence;
- base monthly/weekly planning aggregates while lifecycle remains explicitly draft until transition names are confirmed;
- audit wiring;
- idempotent/transactional command infrastructure scoped to Workforce;
- effective-dated Shift Template / policy infrastructure without hard-coding `17:30-21:00` as invariant.

## Must remain blocked before final Workforce implementation authority

1. Canonical Room/facility source for room-dependent demand merge rules.
2. Final monthly/weekly lifecycle transitions, cutoff, and post-publish correction semantics.
3. Final StaffingPolicy/service-level shape and Manager override/reason semantics.
4. Production-ready CoverageDemand compiler contract against Delivery.
5. Exact stale-edit/idempotency API contract and transactional boundaries must be designed and reviewed, though these are primarily architecture decisions rather than Founder business decisions.

# Suggested implementation slices

Do not implement Workforce as one giant change.

Recommended order after Access Control v1 is integrated:

1. **Workforce Identity Foundation** — StaffMember, capability, User link boundary.
2. **Policy + Shift Template Foundation** — effective-dated config, current evening template represented as data.
3. **PA Weekly Planning** — cycle, offering, request, Manager assignment, publish.
4. **TE Monthly Planning** — availability/preference, class-oriented recurring commitment, publish.
5. **Absence + Support Request** — divergence/support flows and Manager resolution.
6. **Coverage Demand Compiler** — only after Delivery/Room/policy dependencies are explicit.
7. **Daily Coverage** — merge monthly TE + weekly PA + dated exceptions into operational truth.

Each slice must repeat the seven-foundation review at the narrower feature level rather than treating this document as a blanket exemption.

# Acceptance criteria for architecture approval

Before Workforce moves from `PROPOSED` to implementation authority:

- all five blockers above are resolved or explicitly deferred to a smaller implementation slice that does not require them;
- Access Control v1 is available as the only protected TOS authorization path;
- every write command has an identified transaction and idempotency strategy;
- published-plan history is reconstructable after policy changes;
- explicit deny tests exist for scope, self-service ownership, publish permission, assignment permission, and suspended users;
- audit coverage is defined for publish, assignment, policy change, and explicit degraded/override decisions;
- no room-dependent rule is inferred from Path name or UI placement;
- no current operating policy such as `17:30-21:00` is hard-coded as a permanent domain invariant.

# Related

- `../../platform-foundations.md`
- `workforce-scheduling.md`
- `te-pa-operating-model.md`
- `staffing-demand-resolution.md`
- `../approved/tos-access-control.md`
