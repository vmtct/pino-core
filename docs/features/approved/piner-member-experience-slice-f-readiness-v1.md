---
title: Piner Member Experience Slice F Readiness v1
document_type: TECHNICAL_READINESS_PLAN
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
feature_id: piner-member-experience
authority: Technical readiness subordinate to the Founder-approved Piner Member Experience contract, ADR 0029, and owning greenfield feature contracts
---

# Piner Member Experience Slice F Readiness v1

## Purpose

Define the production-shaped integration boundary for the future Piner consumer slice without pretending the slice is executable before its owning contracts are ready.

This document is **not a runtime handoff** and does not change the feature registry state. `piner-member-experience` remains `APPROVED_NOT_HANDOFF_READY` until the unblock conditions below are satisfied and a current-main runtime handoff is explicitly approved.

The immediate benefit is to freeze the consumer architecture now so ongoing UI work can remain useful while Journey, Collection, Home/Explore composition, Parent authentication staging proof, and member transport mature independently.

## Canonical product shell

Production Piner keeps the Founder-approved Household shell:

- authenticated Parent/member context;
- one active Student at a time;
- sibling switching limited to Students the current Parent is authorized to access;
- exactly four primary destinations:
  1. `Trang chủ`;
  2. `Hành trình`;
  3. `Thành quả`;
  4. `Khám phá`;
- Membership/commercial state is supporting presentation, never a fifth primary destination.

Changing Student context swaps every Student-owned projection together. A partial sibling swap is invalid.

## Authority map

Piner is a consumer/composition surface. It owns no canonical learner-delivery fact.

| Concern | Canonical owner | Piner responsibility |
| --- | --- | --- |
| Parent session / credential | `member-authentication` | render authenticated/degraded states |
| Parent → Student authorization | Guardian relationship + member auth service | request only authorized Student projections; never infer from browser state |
| durable House relationship | HouseMembership | presentation only |
| recurring Premium commercial state | Subscription + Enrollment | presentation only; never derive from Membership labels |
| dated delivery | Session / occurrence contracts | presentation only |
| physical presence | StudentVisit | never convert Check-in to Attendance |
| learning participation | Participation / Attendance | presentation only when intentionally projected |
| Open Studio PLG access | OpenStudio listing + OpenStudioPass + owning commands | render canonical access/action state; no local pass ledger |
| Journey | `learner-journey` owning contract | Path-native presentation |
| Collection | `learner-collection` owning contract | durable learner-facing presentation |
| Home | `piner-home-scene` owning contract | deterministic composition only |
| Explore | future ADR-0029-reconciled Piner Explore contract | browse/composition only; no eligibility engine |
| member content | `member-content-access` | capability-driven presentation |

## ADR 0029 boundaries that Piner must preserve

- StudentProfile is learner identity; product depth is not learner identity.
- HouseMembership is durable and must not be used as a shorthand for Premium entitlement.
- recurring Premium uses Subscription + Enrollment.
- Open Studio is universal PLG and is not a `Free tier`.
- OpenStudioPass is distinct from Subscription units, money, Booking, Session, Attendance and StudentVisit.
- old weekly Explore claim semantics are superseded.
- Booking/Registration/Attendance/Visit remain distinct owner facts.

Piner copy may use compact family-facing labels such as `Premium` or `Khám Phá`, but those labels never become authorization inputs.

## Server-side projection doctrine

The browser receives a typed Piner view model only after Core-side authentication and authorization have resolved the current Parent and requested Student.

Required properties:

1. Parent authentication is resolved server-side.
2. Parent → Student authorization is re-checked for every protected read and every protected command.
3. The server returns only the current Parent's authorized Household/Student context.
4. Switching siblings cannot reveal stale data from another Student while a new projection is loading or failing.
5. Auth failure, expired session, dependency failure or unauthorized Student selection fails closed.
6. Browser cache/local storage is never a fallback source for protected learner truth.
7. Piner never reconstructs entitlement, Open Studio Pass state, Booking state, progress, Collection state or commercial balance from labels/counters.

## Consumer view-model boundary

Exact transport route names and wire enums are intentionally deferred to the eventual runtime handoff. The owning Core contracts must first settle their DTOs.

The future production projection should conceptually provide:

### Household context

- current Parent/member presentation identifier;
- authorized Student summaries;
- selected Student identity;
- explicit degraded/auth state.

### Home

- deterministic next-action scene;
- upcoming dated activity summaries;
- current learning focus;
- supporting membership/commercial presentation;
- no business mutation authority.

### Journey

- Path-native journey identity;
- current focus/progress projection;
- milestone/history items from canonical Journey owner;
- no cross-Path synthetic global level unless later explicitly governed.

### Collection

- durable learner-facing outcomes/representations;
- visibility/publication/access state from canonical owner;
- no raw staff Evidence feed by default.

### Explore

- opportunity cards from current owning greenfield delivery/Open Studio contracts;
- explicit canonical actionability/lock state;
- action references owned by Core;
- no local eligibility or pass calculation.

## Transport requirement

Production Piner needs a dedicated authenticated **member/Piner transport boundary** from Core or an equivalent private service surface whose authentication and Student authorization semantics are explicit.

This readiness plan does **not** authorize inventing a public endpoint merely to connect the UI early.

### Current pino-web blocker

Current `pino-web` production configuration still contains a legacy/dev `PINO_CORE_BASE_URL` pointing at a `pino-core-dev...workers.dev` origin and retains several Notion data-source bindings used by older web flows.

For Slice F:

- that public dev Core origin is **not** an acceptable production Piner authority;
- legacy Notion business reads are **not** an acceptable fallback for protected Piner learner/commercial/access truth;
- the runtime handoff must define the authenticated member transport and deployment binding before Piner merges to an auto-deploying `pino-web` main;
- fail closed if that transport is unavailable rather than silently falling back to Notion or fixture state.

Public acquisition/Open Studio content may keep its separately governed public contracts; this rule concerns protected Piner member truth.

## No-migration consumer rule

The Piner consumer slice should require **no Piner-owned D1 business schema** merely to compose the four destinations.

Any new persistence belongs to the owning feature handoff (for example Journey, Collection, Home policy/configuration, or a reconciled Explore owner), not to the browser shell.

A future Slice F runtime handoff may add transport/projection code and deployment bindings, but it must not create a duplicate Piner ledger for:

- membership/commercial state;
- passes/claims;
- bookings/enrollments;
- attendance/visits;
- learner progress;
- collection items;
- rewards/companion/world state.

## Current prerequisites and blockers

### Already materially available on current main

The greenfield base now includes local-integrated owner foundations for dated delivery/capacity, Participation/Attendance/Visit/Diary, Open Studio PLG and member-content access. Parent PIN runtime work exists under its v2 handoff and remains separately governed for staging/production enablement.

These foundations reduce future Slice F work, but they do not by themselves make Piner executable.

### Blocking owner contracts

Slice F remains blocked until current-main contracts/handoffs exist and are integrated enough for Piner to consume:

1. `learner-journey` — currently approved product contract but not runtime-handoff ready;
2. `learner-collection` — currently approved product contract but not runtime-handoff ready;
3. `piner-home-scene` — currently approved product contract but not runtime-handoff ready;
4. `piner-explore` — current historical spec is superseded/reconstructed-only and must be reconciled to ADR 0029/Open Studio PLG before it becomes implementation authority;
5. Parent/member authentication — Parent PIN v2 must provide the required session + authorized Student behavior in the environment targeted by the Piner runtime handoff;
6. recurring-learning commercial projection — current Subscription/Enrollment/HouseMembership owner state needed by member presentation must have a stable read contract;
7. authenticated member/Piner transport — production-safe transport/binding must be defined; the existing public dev Workers endpoint is not sufficient.

## Unblock criteria for an official runtime handoff

Promote this readiness plan into a current-main `HANDOFF` only when all of the following are true:

- Journey has an executable/integrated typed read contract required by Piner;
- Collection has an executable/integrated typed read contract required by Piner;
- Home scene resolver/read model is handoff-ready or integrated;
- Explore has been reconciled to ADR 0029 and its owning Open Studio/delivery contracts;
- Parent PIN/member session + Guardian-based Student authorization are demonstrably usable in the target non-production integration environment;
- recurring-learning membership/commercial read projection is stable enough for Piner presentation;
- member/Piner transport choice is explicit and private/authenticated as required;
- pino-web production wiring no longer depends on the public dev Core origin for protected Piner truth;
- branch-only Piner UI contract tests remain green against the agreed DTO adapter;
- Founder separately approves any production merge/deployment gate.

## Required runtime acceptance tests

The eventual Slice F handoff must include at least:

### Authentication and isolation

- unauthenticated Piner fails closed;
- expired/invalid Parent session fails closed;
- Parent can see only currently authorized Students;
- manually supplied unauthorized Student ID is rejected server-side;
- switching Student replaces all Student-owned content atomically from the consumer perspective;
- dependency/auth failure never reveals cached sibling data.

### Information architecture

- exactly four primary destinations remain;
- Membership is supporting presentation only;
- no staff/TOS controls appear in Piner.

### Home

- deterministic source ordering/priority from the owning Home contract;
- no frontend-derived eligibility or next-action business truth.

### Journey

- Path-native progression remains intact;
- no fabricated common learner level;
- correction/version changes preserve canonical provenance.

### Collection

- durable outcomes only from canonical Collection owner;
- privacy/withdrawal/access changes propagate correctly;
- no raw Evidence feed becomes the default learner collection.

### Explore / Open Studio

- OpenStudioPass is never conflated with HouseMembership, Subscription, Enrollment or generic `Premium` labels;
- actionable/locked state comes from canonical owner output;
- no browser pass counter, weekly claim or eligibility ledger exists;
- stale capacity/action transitions fail according to owning command semantics.

### Consumer architecture

- no direct Notion lookup for protected Piner business truth;
- no production protected Piner read through the current `pino-core-dev...workers.dev` base URL;
- no MutationObserver/text scanning/DOM rewrite as business logic;
- no legacy `/api/pinoria-prototype`, controller relay or branch-local persistence path enters production Piner;
- fixtures cannot be selected as production source.

## Relationship to current branch-only UI work

The branch-only `pino-web` Piner shell may continue to be used as presentation/integration evidence while this readiness plan is blocked.

That branch must remain:

- fixture/source-seam based;
- non-canonical;
- non-mutating;
- unmerged into auto-deploying production main;
- subordinate to the eventual Core DTO and transport handoff.

The UI branch is not implementation evidence for `piner-member-experience` until an approved runtime handoff says so.

## Stop conditions

Stop and return to governance rather than coding around the issue if:

- an owning feature contract is missing or contradictory;
- a proposed adapter would require Piner to infer business state locally;
- protected Piner data can only be obtained from public dev Core or legacy Notion authority;
- sibling authorization cannot be re-checked server-side;
- the transport requires reopening Core public ingress;
- implementation would merge a fixture or prototype relay into production;
- a runtime change would require production migration, secret, domain, Access, route or deployment mutation without its separate approval.

## Production authorization

None.

This document authorizes no production migration, secret installation, Worker deploy, route/domain/Access mutation, `pino-web` main merge, learner-data mutation, Open Studio Pass mutation, Booking/Enrollment mutation, or Arrival live test.
