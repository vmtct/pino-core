---
title: Pinoria House Presence Experience Runtime Handoff v1
feature_id: pinoria-house-presence-experience
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/pinoria-house-presence-experience.md
---

# PNR-HOUSE-VIS Runtime Handoff v1

## Authorized implementation
Implement the visual House runtime on current Team main while consuming only canonical `PNR-HOUSE` projection contracts. No Core schema or presence mutation changes are authorized in this slice.

## Delivery boundary
- Rebuild/port arrival, ambient, and departure presentation from reviewed prototype evidence.
- Introduce layered scene masks and layered minichar rendering.
- Implement bounded graph/navmesh movement plus idle/social spacing.
- Keep all world-position state ephemeral in the TV client.
- Reconcile from House snapshot on reconnect; events after cursor only drive new transitions.

## Parallel-work boundary
This slice may proceed in parallel with `PNR-WARD` while `PNR-HOUSE-VIS` owns TV/House scene modules and `PNR-WARD` owns Core wardrobe persistence/contracts. Do not edit wardrobe persistence or TOS inventory/equip UI here.

## Required tests
- arrival once per committed Check-in event;
- departure once per committed Check-out event;
- reconnect snapshot without historical replay;
- deterministic bounded motion with 40 characters;
- layer/occlusion correctness for representative House zones;
- missing/invalid character projection fails visibly without inventing state.

## Stop conditions
Stop if implementation requires new canonical presence semantics, persistent world coordinates, prototype auth/store reuse, or production/shared mutation.

## Definition of done
Exact Team head has green lint/typecheck/tests/build, browser validation proves arrival → ambient → departure and reconnect behavior, prototype boundaries are honored, and no production promotion occurs.

## Purpose
Deliver the approved visual House presence loop without changing canonical presence truth.

## Scope
Team TV/House arrival, ambient layered scene, minichar renderer, bounded movement graph/navmesh, social spacing, departure, and reconnect projection behavior only.

## Non-goals
No Core schema, Visit/Attendance semantics, wardrobe mutation, Wish, Shop, Companion, physics, learner navigation, or production promotion.

## Dependencies and prerequisites
Consume `pinoria-house-rollout` at `LOCAL_INTEGRATED`; use its current snapshot/event and character projection contracts.

## Module and ownership boundary
`PNR-HOUSE` owns presence/event truth. Team TV owns ephemeral presentation only. `PNR-WARD` may later enrich the character projection but does not transfer authority to TV.

## Persistence and migration
No persistence or migration is authorized. Position/path/idle/social state remains in-memory presentation state.

## Access and trust boundary
TV remains read-only behind the existing service binding/deployment credential and never accepts browser actor claims as authority.

## Lifecycle and time
Arrival follows a new committed Check-in event; ambient lasts while snapshot presence is open; departure follows committed Check-out; reconnect rebuilds from current snapshot.

## Mutation safety, idempotency, and concurrency
This slice issues no canonical mutation. Event dedupe and cursor ordering come from `PNR-HOUSE`; presentation must tolerate duplicate delivery without duplicate characters.

## Audit and provenance
No new canonical audit store. Preserve event/request identifiers in diagnostic logs without learner-private payload expansion.

## Policy and configuration implications
Motion timing, node density, animation duration, and layer assets are presentation/deployment configuration, not business policy.

## Errors and observability
Expose disconnected/reconciling/live state, invalid projection diagnostics, and safe fallback rendering. Never invent presence after Core failure.

## Validation commands
Team: `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`, plus browser/runtime validation for 40-character ambient behavior and reconnect.

## Rollout and rollback safety
Implementation/staging only until explicit release approval. Rollback is presentation-code rollback; no canonical data rollback is required.

## Implementation stop conditions
Stop if current projection contracts are insufficient without new canonical presence semantics, if prototype business/auth code is required, or if shared/production mutation is needed.

## Independent audit
A fresh reviewer must compare current Team diff with the parent spec, prototype intake boundaries, snapshot/event contracts, 40-character behavior, and production exclusions before merge/release.
