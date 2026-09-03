---
title: BO School Student Companion Actions F4a
feature_id: bo-operational-read-plane
feature_code: PLT-BO
document_type: FEATURE_INCREMENT
spec_status: APPROVED
implementation_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-directed F4 routine Companion action increment on 2026-09-03
parent_spec: docs/features/approved/bo-operational-read-plane.md
surfaces: pino-core, pino-team-os
---

# PLT-BO/F4a — SCHOOL Student Companion Feed

Status: APPROVED IMPLEMENTATION INCREMENT
Feature: `PLT-BO` / `bo-operational-read-plane`
Surface: `BO`
Owner composition: `School > Students > Pinoria`

## Outcome

A permitted BO operator can feed one selected Student's ACTIVE Companion from Student 360 without moving Companion business authority into PLT-BO.

F4a exposes only the existing canonical Pinoria Feed command. Fruit and Water Sigil manual correction, Hatch, Ritual, Evolve, Retire, catalog editing and direct persistence remain outside this increment.

## Canonical ownership

- Student identity and Student 360 composition stay with PLT-BO.
- Companion ownership, Fruit economy, feed progression, readiness transition, audit and replay semantics stay with approved Pinoria Companion readiness contracts.
- BO must delegate Feed to `PinoriaCompanionReadinessService`; it may not update Companion or wallet tables directly.
- Existing Fruit grant and Water Sigil award commands remain evidence-backed learning operations and are not repurposed as admin corrections.

## Command contract

Core exposes one bounded private BO mutation:

`POST students/:studentProfileId/pinoria/companions/:companionId/feed`

The request body is empty and `Idempotency-Key` is mandatory at the Team facade. Core derives replay evidence through the existing BO transport contract.

The BO client does not choose a Center. Core resolves the Student's current operational context from exactly one OPEN Visit and uses that Visit's Center for permission and canonical Feed validation.

## Read capability projection

`GET students/:studentProfileId/pinoria` continues to return canonical readiness and now also projects the current Visit state plus Feed availability.

Feed availability can fail with `NO_OPEN_VISIT`, `MULTIPLE_OPEN_VISITS`, `NO_FRUIT`, `RITUAL_READY`, `FEED_LIMIT_REACHED`, `LEVEL_UNDEFINED`, or `NOT_AUTHORIZED`. This projection is UX guidance only; POST revalidates every invariant.

## Authorization

Feed requires the normal BO surface gate, `student.profile.view`, and `pinoria.companion.feed` at the Center of the one OPEN Visit. A read-only Student viewer can still inspect Companion state but receives `NOT_AUTHORIZED` and no enabled Feed CTA.

Authorization projected by GET never replaces authorization on POST.

## Mutation safety

- No client-selected Center is accepted.
- Zero OPEN Visits fails closed.
- Multiple OPEN Visits fail closed; attendance must be reconciled first.
- Core validates Student ownership, ACTIVE Companion state, Fruit balance, materialization level, feed limit and readiness state at command time.
- Existing atomic wallet/progression write, audit event and replay receipt remain authoritative.
- Team retains the same idempotency key across an uncertain retry and clears it only after success.

## Team composition

The existing F3 `Pinoria · canonical` Student card becomes an operator card when Feed is permitted. Each Companion exposes a contextual `Cho ăn 1 Trái` CTA and a confirmation sheet that previews Fruit and feed-count changes.

The confirmation sheet must state that the preview is not authority and Core will validate again. Disabled reasons must be explicit on mobile and desktop.

## Explicit non-goals

- no schema or migration;
- no new permission or role;
- no Fruit or Water Sigil manual correction;
- no Hatch, Ritual, Evolve, Retire or restore/reconcile action;
- no catalog, Wish, Wardrobe or TV authoring;
- no direct Team D1 access;
- no wildcard Pinoria write facade;
- no production deployment.

## Acceptance

- a permitted operator can Feed exactly the selected Student's selected ACTIVE Companion;
- Feed consumes exactly one canonical Fruit and advances only that Companion through the existing Pinoria transaction;
- identical replay is idempotent and preserves the canonical receipt;
- missing Feed authority returns 403 on POST and disables the CTA in the read projection;
- no OPEN Visit and multiple OPEN Visits both fail closed;
- read projection never becomes mutation authority;
- Team facade allowlists only the exact Student Companion Feed POST pattern and requires `Idempotency-Key`;
- no Fruit/Sigil correction or lifecycle mutation is surfaced;
- desktop and 390px mobile layouts have no horizontal overflow.
