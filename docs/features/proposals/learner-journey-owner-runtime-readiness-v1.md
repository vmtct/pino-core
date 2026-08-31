---
title: Learner Journey Owner Runtime Readiness v1
feature_id: learner-journey
document_type: TECHNICAL_READINESS_PROPOSAL
spec_status: PROPOSED
parent_spec: docs/features/approved/learner-journey.md
related_handoff: docs/features/approved/learner-journey-f0-read-runtime-handoff-v1.md
proposal_status: PROPOSED_FOR_REVIEW
canonical_repo: pino-core
authority: Proposal only; does not change registry readiness or authorize runtime implementation
---

# Learner Journey Owner Runtime Readiness v1

## Purpose

Close the owner-contract gap that currently blocks the read-only Piner F0 Journey handoff.

The approved Journey product contract is already clear about authority and Path-native progression. What is still missing is the exact current-main technical owner model for versioned Journey definitions, learner Journey identity, recognized progress, definition binding and typed read ports.

This proposal deliberately does **not** promote `learner-journey` to `READY_FOR_IMPLEMENTATION`.

## Current-main evidence

Current Core already provides useful owner foundations:

- canonical Student and Guardian authorization in Identity;
- Path/Catalog and Piano repertoire/progression definitions;
- recurring Subscription/Enrollment runtime in Membership;
- Running Class/Session in Delivery;
- Participation/Attendance/Diary provenance;
- Piano-specific `StudentRepertoireProgress` and `PianoMilestoneAchievement` runtime in `learning-progress`.

The last item is important but insufficient as the cross-Path Journey owner: it proves one grammar (`REPERTOIRE_PIECE`) rather than the whole approved Journey capability.

## Proposed owner shape

Use a **shared Journey envelope + Path-native progress adapters**. Do not build a generic LMS level table and do not derive one global learner percentage.

### Shared envelope

A future implementation handoff should define exact schema and repository contracts for:

- `JourneyDefinitionId` — immutable/versioned definition identity for one Path grammar;
- `JourneyId` — durable Student + Path learner Journey identity;
- definition version binding for every recognized progress fact;
- optional Track identity where the Path definition owns tracks;
- current versus vested/historical Journey visibility;
- deterministic member-read ordering for multiple active/current Paths.

The shared envelope should answer **which definition and Path context interpret the learner state**, not flatten every Path into the same progress fields.

### Path-native progress

The owner exposes a discriminated Journey projection by grammar:

- `REPERTOIRE_PIECE` — PianoHouse per-piece repertoire + recognized milestone/checkpoint;
- `ATTENDANCE_CHECKPOINT` — only for Path definitions that explicitly treat qualifying attended-session count as progression input;
- `SKILL_TOPOLOGY` — recognized nodes/skills/prerequisites, not a fabricated percentage;
- `PATH_NATIVE` — a versioned Path adapter when the other grammars are semantically wrong.

Existing Piano progress should be treated as current-main owner evidence and adapted, not copied into a second Piner ledger.

## Persistence decision to close before runtime

The implementation handoff must choose and document one exact persistence strategy from current main. The recommended direction is:

1. persist a small shared Journey/definition envelope;
2. keep grammar-specific recognized facts in Journey-owned or already-authoritative learning-progress tables behind typed application ports;
3. bind every recognized fact to the applicable definition/version;
4. avoid a generic mutable JSON progress blob as the sole source of truth;
5. avoid cross-module convenience SQL from Journey into Membership/Delivery/Participation adapters.

If existing Piano tables remain the authoritative `REPERTOIRE_PIECE` fact store, the handoff must define their relationship to the shared Journey envelope and prove there is no duplicate progress truth.

## Definition lifecycle to close

The technical handoff must specify:

- stable canonical definition id + integer version;
- draft/publish/effective semantics, or the repository-current equivalent;
- how a Student/Session context binds to one definition version;
- how later definition publication avoids reinterpreting historical recognition;
- how explicit migration between definition versions is represented and audited;
- how Path presentation metadata is separated from business Policy Center state.

No unset curriculum value may be invented merely to complete a schema. In particular, Little Piner Piano exact level count remains unset until its owning definition is approved.

## Student Journey lifecycle to close

The implementation handoff must define:

- when a Student Journey is created;
- whether one Student may have multiple current Journeys inside one Path and under what explicit rule;
- active/end/re-entry semantics independent of Subscription renewal;
- how rolling Enrollment selects Student-specific Journey context;
- how current access affects visibility without deleting vested history;
- how `NO_ACTIVE_JOURNEY` is distinguished from dependency failure.

Commercial Enrollment must not automatically masquerade as recognized Journey progress.

## Recognition and provenance

The owner contract must preserve the approved separation:

`Session / Attendance / Evidence / Assessment -> recognition rule -> Achievement / Journey Progress`

Requirements for the eventual handoff:

- Attendance is not universal mastery;
- duplicate source delivery cannot duplicate recognition;
- retries use canonical source/idempotency identity;
- prerequisite checks and recognition commit atomically where mutation exists;
- corrections preserve provenance rather than rewriting history silently;
- source Session/Diary/Assessment identifiers remain internal provenance and staff-only notes never enter the member DTO.

## Minimum F0 read port

Once owner persistence is resolved, expose one Journey-owned application contract equivalent to:

```ts
interface MemberJourneyReader {
  readForStudent(studentProfileId: StudentProfileId, asOf: string): Promise<MemberJourneyProjection>;
}
```

The private member transport remains responsible for full Parent-session resolution and Guardian authorization before invoking this read.

The DTO continues to follow the approved F0 handoff: `READY | NO_ACTIVE_JOURNEY`, `journeys[]`, Path identity, definition id/version, grammar, focus, grammar-native progress, last recognized time and server `asOf`.

## Founder Path coverage decision — 2026-08-29

Founder approved **PATH_BY_PATH_WITH_EXPLICIT_SUPPORT** for Piner F0.

Runtime consequences are mandatory:

- Core may ship a Path adapter independently when its owner definition/progress contract is exact;
- every Student-relevant current Path must return an explicit `SUPPORTED` or `UNSUPPORTED` support state;
- an unsupported Path must never be collapsed into `NO_ACTIVE_JOURNEY`;
- Piner must not fill unsupported state from fixtures, Notion, Attendance inference, sibling data or another Path's grammar;
- unsupported Paths remain visible as bounded canonical state while their adapters are implemented;
- the first implementation may therefore support PianoHouse without inventing Little Piner Piano levels that are still unsettled.

## Required implementation-readiness evidence

Before changing the registry to `READY_FOR_IMPLEMENTATION`, a fresh reviewer must identify and verify:

1. exact migration head and Journey-owned tables/repository interfaces;
2. exact definition/version persistence and indexes;
3. exact relationship to existing Piano progress tables;
4. typed Identity/Catalog/Membership/Delivery/Participation ports used by Journey;
5. no imports of another module's persistence adapter and no convenience cross-domain SQL;
6. idempotency/concurrency/audit behavior for recognition and corrections;
7. Path-native adapter semantics for each Path included in the first rollout;
8. member DTO redaction and `NO_ACTIVE_JOURNEY` semantics;
9. fresh local migration + full repository verification;
10. an independent spec ↔ schema/source ↔ tests audit with no unresolved P0/P1 findings.

## Explicit non-goals

This readiness proposal does not authorize:

- Piner frontend reconstruction;
- Home resolver implementation;
- Collection or Practice runtime;
- generic mastery percentage/global level;
- importing prototype fixtures or Notion as Journey truth;
- production migration, binding, deploy or traffic cutover;
- a new curriculum value that is not already approved.

## Exit criterion

This proposal can be replaced by a registered `READY_FOR_IMPLEMENTATION` owner implementation handoff only after the persistence/definition lifecycle, Path coverage rule, current-main module ports, migration boundary and automated acceptance tests are exact enough that Implementation agent can implement without making a new product or architecture decision.
