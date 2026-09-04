---
title: BO School Student Pinoria F3
feature_id: bo-operational-read-plane
feature_code: PLT-BO
document_type: FEATURE_INCREMENT
spec_status: APPROVED
implementation_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-directed Student plus Companion BO increment on 2026-09-02
parent_spec: docs/features/approved/bo-operational-read-plane.md
surfaces: pino-core, pino-team-os
---

# PLT-BO/F3 — SCHOOL Student Pinoria Summary

Status: APPROVED IMPLEMENTATION INCREMENT
Feature: `PLT-BO` / `bo-operational-read-plane`
Surface: `BO`
Owner composition: `School > Students`

## Outcome

A Manager selecting one Student in the canonical `/bo/learners` workspace can inspect that learner's current Pinoria Companion readiness without leaving Student management.

F3 is presentation/composition only. It does not move Pinoria business authority into PLT-BO.

## Canonical ownership

- Student identity stays with canonical Student Profile.
- Fruit, Water Sigil and Companion readiness stay with approved `PNR-COMP-READY` contracts.
- Companion catalog, acquisition, hatch, feed and Ritual remain Pinoria-owned operations.
- The reconstructed `PNR-COMP` management document is historical evidence only and is not implementation authority for new mutations.

## Read contract

Core exposes one bounded private BO read:

`GET students/:studentProfileId/pinoria`

Projection:
- learner Fruit balance;
- Water Sigil credential presence and awarded time;
- ACTIVE Companions only;
- canonical Species identity/display name;
- acquired time;
- materialization level, state, stage feed count, readiness rule and version.

The projection does not expose mutation commands, private audit payloads, raw ledger history, Eggs, Wish state, wearable state or TV queue state.

## Authorization

The caller must pass BO surface authorization and `student.profile.view`. This grants only the bounded Student-detail read. Existing Pinoria mutation permissions are neither implied nor widened.

## Team composition

Inside the selected Student detail, render a `Pinoria · canonical` read-only card after current learning and before family/membership context.

The card shows Fruit, Water Sigil, active Companion count and one compact readiness card per Companion. Empty and unavailable states must be explicit. No mock fallback is allowed.

## Explicit non-goals

- no schema or migration;
- no new permission or role;
- no Egg grant/species authoring;
- no Fruit grant, Water Sigil award, feed or Ritual action;
- no readiness-threshold configuration;
- no production deployment.

## Acceptance

- selected Student Pinoria data comes only from canonical Core D1 through the private BO binding;
- switching Students cannot display a stale previous Student result;
- zero Fruit, no Sigil and no Companion are valid states;
- only ACTIVE Companions are returned;
- Student BO cannot invoke any Pinoria mutation through this increment;
- desktop and mobile BO layouts have no horizontal overflow.
