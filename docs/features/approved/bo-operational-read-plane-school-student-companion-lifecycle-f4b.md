---
title: BO School Student Companion Lifecycle Actions F4b
feature_id: bo-operational-read-plane
feature_code: PLT-BO
document_type: FEATURE_INCREMENT
spec_status: APPROVED
implementation_status: NOT_STARTED
readiness_status: APPROVED_NOT_IMPLEMENTATION_READY
canonical_repo: pino-core
authority: Founder-directed F4b roadmap reservation on 2026-09-03; implementation requires a later Pinoria authority reconcile
parent_spec: docs/features/approved/bo-operational-read-plane.md
surfaces: pino-core, pino-team-os
---

# PLT-BO/F4b — SCHOOL Student Companion Lifecycle Actions

Status: **APPROVED ROADMAP — NOT IMPLEMENTATION READY**
Feature: `PLT-BO` / `bo-operational-read-plane`
Surface: `BO`
Owner composition: `School > Students > Pinoria`

## Intent

Preserve the next Companion-management increment after F4a so the lifecycle roadmap is canonical even before runtime work begins. F4b is a BO operator surface over Pinoria-owned lifecycle commands; it does not transfer Companion state-machine authority into PLT-BO.

This document is a roadmap reservation, not implementation authority. The active PLT-BO runtime handoff remains F4a v5 and continues to prohibit lifecycle mutations.
## Candidate lifecycle scope

- **Hatch**: allow an authorized operator to invoke an existing canonical Companion Hatch command only when Pinoria projects the target Egg/Student as eligible.
- **Ritual / evolution**: allow an authorized operator to invoke the existing canonical Companion Ritual only when Pinoria reports `READY_FOR_RITUAL`.
- **Evolve is not a second mutation in the current model**: the approved Pinoria readiness contract states that Ritual is the only command that advances materialization level and creates evolution presentation. F4b must preserve that unless the Pinoria owner contract is explicitly changed.
- **Retire**: reserve this as a possible exceptional lifecycle action, but do not implement or expose it until a separate approved Pinoria retire contract defines state transition, permission, audit, replay and recovery semantics.

## Canonical ownership

- PLT-BO owns Student 360 composition and operator presentation only.
- Pinoria owns Companion ownership, Hatch/Ritual eligibility, lifecycle state, materialization advancement, progression invariants, audit and replay.
- Access Control owns permission evaluation and actor authority.
- Participation may provide presence/Center context when a canonical Pinoria command requires it.
- Team must never write Companion lifecycle state, level or presentation state directly.

## Implementation-readiness gates

F4b may move to implementation-ready only after all of these are reconciled:

1. exact existing Hatch and Ritual command contracts and their current owner feature are identified;
2. BO-specific capability projection is defined without duplicating lifecycle rules;
3. Center/context resolution and required permissions are explicit and server-authoritative;
4. idempotency, concurrency and audit semantics are proven end-to-end;
5. the UI renders only server-projected available actions and POST revalidates every invariant;
6. Retire is either backed by a separately approved Pinoria contract or removed from the implementation packet.
## Explicit non-goals while planned

- no new runtime route or permission;
- no manual Fruit or Water Sigil correction;
- no direct level/materialization edit;
- no Restore/Reconcile or hard delete;
- no Species, catalog, Wish, Wardrobe or TV authoring;
- no client-inferred readiness or lifecycle transition;
- no schema, migration, deployment or production mutation.

## Promotion to implementation-ready

A later handoff must explicitly name the bounded command set, owner feature(s), permission keys, context derivation, API shape, failure semantics, tests and rollback boundary. Until that handoff is approved, agents must stop before coding F4b.

## Relationship to earlier increments

- F2 provides the selected Student 360 surface.
- F3 composes canonical Pinoria state into Student detail.
- F4a adds only routine Feed through the existing Pinoria command.
- F4b is the reserved lifecycle layer above F4a and must not weaken any F4a fail-closed boundary.

## Implementation stop conditions

Stop if F4b would require BO-owned lifecycle rules, a second `Evolve` mutation alongside canonical Ritual, direct Companion persistence, wildcard Pinoria writes, client-selected authority context, implicit Retire semantics, or any mutation whose owner/audit/replay contract has not been approved.