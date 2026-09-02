---
title: Piano Practice Repertoire Access Handoff v1
feature_id: piano-practice
feature_code: PSP-PIANO
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
handoff_status: READY_FOR_IMPLEMENTATION
scope: F1_REPERTOIRE_ACCESS
---

# Piano Practice Repertoire Access Handoff v1

## Purpose

Allow authorized BO Staff to grant or revoke one Student's full Practice access to one published Piano repertoire without changing Subscription, Journey progress, `CURRENTLY_LEARNING`, specialty entitlement, or Practice resource publishing semantics.

## Scope

F1 adds a durable Student + PianoRepertoireItem access grant, BO management commands, member-library projection, and Piner consumption. `PSP-PIANO` remains the single feature owner; Core, BO, and Piner are delivery packets.

## Delivery packets

| Packet | Name | Bounded scope |
|---|---|---|
| `PSP-PIANO/F1-CORE` | Repertoire Access Authority | Core grant persistence, grant/revoke commands, canonical permission + Path authorization, audit/history, effective Practice access, and member projection. |
| `PSP-PIANO/F1-BO` | Repertoire Access Management | BO learner + published-repertoire selection, effective-access display, grant/revoke controls. BO never owns entitlement truth. |
| `PSP-PIANO/F1-PINER` | Repertoire Access Consumption | Piner consumes the member projection and exposes granted repertoire/library/player access read-only. |

`PSP-PIANO/F1 composed` is an integration/audit label only, not a fourth packet or feature owner.

## Required module boundary

Core owns grant persistence, effective access resolution, authorization, audit, and history. BO is a control surface. Piner consumes member projections only and never writes grants.
## Persistence and migration

Add immutable `piano_repertoire_access_grants` history with half-open validity, actor/reason provenance, optional expiry, explicit revoke fields, published-repertoire + House-membership target guards, and no overlapping non-revoked intervals for the same Student/repertoire.

## Errors

Invalid target/interval fails closed; overlapping or history-changing mutations conflict; unknown grant/repertoire is not found; permission denial maps to the existing bounded Practice forbidden response.

## Required tests

- explicit grant gives FULL access to exactly one published repertoire;
- grant does not create/update Subscription, Journey/progress, or specialty state;
- duplicate idempotency replays; changed request/overlap fails closed;
- revoke preserves history and removes effective grant authority;
- BO derives Path authorization from canonical repertoire/grant context;
- member transport does not expose internal authority provenance.

## Validation commands

`npm run typecheck`, focused Vitest composition, migration portability, feature governance, lint, `git diff --check`, then full `npm run verify`.

## Definition of Done — F1 Repertoire Access

Core, BO and Piner packets compose so an authorized Staff user can select a Student and published repertoire, grant access, see it in the learner library/player, revoke it, and observe the grant disappear without unrelated learner/commercial mutation.
## Non-goals

No pricing/billing, Subscription mutation, automatic learning-progress start, Practice Submission, Evidence/Collection flow, new Practice Resource format, or Piner CMS behavior.

## Dependencies and prerequisites

Consume existing TOS/BO Access Control, Member Authentication, House Membership, published Piano repertoire, and F0 Practice publish/player contracts. F1 does not require PLT-JOURNEY mutation authority.

## Access and trust

BO mutation requires `practice.repertoire_access.manage` at `GLOBAL` or canonical repertoire `PATH` scope. Caller-provided Path IDs never prove authority. Founder V1 receives the permission through the protected system-role registry, not feature-specific hard-coding.

## Lifecycle and time

Grant validity is half-open `[validFrom, validUntilExclusive)`. Null end means unbounded until revoke. Revoke is durable history and never deletes the grant.

## Mutation safety and concurrency

Grant creation is idempotent by command receipt. Overlapping non-revoked intervals for one Student/repertoire fail closed. Revoke is idempotent and only appends terminal revoke provenance.
## Audit and provenance

Grant/revoke audit preserves actor, Student, repertoire, interval, reason, request context, and immutable grant ID. Audit never becomes entitlement storage.

## Policy and configuration implications

This is explicit operational authority, not pricing Policy and not a replacement for Membership/Journey. No new environment variable or deployment secret is introduced.

## Rollout and rollback safety

Roll out Core before BO/Piner consumers. Rollback may hide the new surfaces while retaining grant history; do not destructively delete grants or reinterpret existing Subscription/progress state.

## Implementation stop conditions

Stop and reconcile on destructive migration drift, permission-scope changes, any proposal to mutate Subscription/Journey as a side effect, or any change that makes BO/Piner an authority owner.

## Independent audit

Before merge, independently audit exact-head persistence immutability, server-derived Path authorization, idempotency/concurrency, member data minimization, and composed Core + BO + Piner behavior.