---
title: Pinoria House Presence Experience
feature_id: pinoria-house-presence-experience
feature_kind: EXPERIENCE_SLICE
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
surfaces: pino-team-os
---

# Pinoria House Presence Experience

## Intent
Turn canonical House presence into the daily visible Pinoria heartbeat: learner Check-in triggers an arrival performance, the minichar joins a layered living House, and Check-out triggers departure before despawn.

## Authority boundary
`PNR-HOUSE` remains authority for canonical presence composition, `StudentVisit`, character identity, event ordering, and TV snapshot/reconnect contracts. This slice owns presentation/runtime behavior only and creates no competing Core truth.

## MVP behavior
- Consume canonical House snapshot and ordered arrival/departure events.
- Render each learner as a layered minichar using canonical character/loadout projection.
- Arrival temporarily takes presentation focus, then returns to the ambient House.
- Ambient House uses bounded motion graph/navmesh nodes, idle/walk states, occupancy limits, and simple social spacing.
- Check-out transitions the character toward departure, performs the departure moment, then despawns.

## Runtime rules
- Position, path progress, idle timers, and social pairing are ephemeral TV state and are not persisted to Core.
- Reconnect rebuilds current population from the canonical snapshot and must not replay historical arrival performances.
- Runtime target remains usable with at least 40 simultaneous characters.
- Layer masks/occlusion determine whether a character passes visually in front of or behind House scenery.
- No continuous physics, authoritative world coordinates, multiplayer networking, or learner-controlled navigation in MVP.

## Prototype reuse
Selectively port reviewed visual ideas from `prototype/pinoria-full-ui-v1`, especially arrival/departure scenes, layered masks, ambient motion graph/navmesh, and social spacing. Do not reuse prototype stores, relays, auth, APIs, or route-local business truth.

## Acceptance criteria
1. Canonical Check-in visibly produces one arrival performance and exactly one ambient character.
2. Canonical Check-out visibly produces departure and removes the character.
3. Snapshot reconnect reconstructs current presence without duplicate performances.
4. At least 40 characters remain legible and movement remains bounded without persistent collisions/stacking.
5. Rendering correctly applies canonical layered character/loadout data without writing domain state.
6. Production promotion remains separately approved.

## Non-goals
Wardrobe ownership/equip mutations, Wish draw/economy, shop, Companion, rewards, learner-controlled movement, physics simulation, and production deployment.

## Platform Foundations Review
### F1 Domain authority
Canonical presence, identity, event ordering, and character data remain in Core under `PNR-HOUSE`; this experience owns no domain truth.
### F2 Access and trust
TV is read-only through the existing trusted projection boundary; no browser actor claim grants authority.
### F3 Lifecycle and time
Presentation lifecycle is arrival → ambient → departure, reconstructed from current snapshot after reconnect.
### F4 Mutation safety
No canonical mutation is introduced; duplicate/out-of-order events are deduplicated by existing House event identity/cursor semantics.
### F5 Audit and provenance
No new audit store; preserve request/event identifiers for diagnostics with minimal learner data.
### F6 Policy and configuration
Movement timing, scene nodes, masks, and animation assets are presentation configuration, not business policy.
### F7 Errors and observability
Disconnected/reconciling/live and invalid-projection states are explicit; Core unavailability never causes invented presence.
