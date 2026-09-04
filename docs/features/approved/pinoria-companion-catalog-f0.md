---
title: Pinoria Companion Catalog F0
feature_code: PNR-COMP/F0-CATALOG
feature_id: pinoria-companion-catalog
feature_kind: PRODUCT_CAPABILITY
domain: PINORIA
spec_status: APPROVED
implementation_status: IN_PROGRESS
canonical_repo: pino-core
overlap: PNR-COMP-READY
---

# PNR-COMP/F0-CATALOG — Companion Species Catalog

## Purpose

Define what a Companion species is independently from learner ownership, feeding, ritual execution, Wish acquisition, Wardrobe, and TV rendering.

F0 is the canonical content authority for creating a new Companion species and describing every visual materialization stage that the product may render.

## Boundary

F0 owns:

- species identity and display name;
- egg, sigil, and presentation profile references;
- ordered materialization stages;
- one visual asset reference per stage;
- optional stage label and presentation metadata;
- lifecycle DRAFT -> ACTIVE -> ARCHIVED;
- immutable published version semantics.

F0 does not own:

- learner ownership or active Companion selection;
- feeding ledger or resource economy;
- readiness evaluation;
- ritual transaction execution;
- Wish drop logic;
- Wardrobe loadout;
- TV business state.

## Variable-stage model

A species MUST NOT be hard-coded to a fixed number of stages. Catalog shape is ordered and open-ended:

`	s
interface CompanionCatalogV1 {
  schemaVersion: 1;
  stages: Array<{
    level: number;
    label: string;
    visualAssetKey: string;
  }>;
  transitions: Array<{
    fromLevel: number;
    toLevel: number;
    requirements: Array<
      | { kind: 'FEED_FRUIT'; amount: number }
      | { kind: 'CREDENTIAL'; credentialKey: string }
    >;
  }>;
}
`

Stages are contiguous, start at level 1, and each transition must connect adjacent stages. Duplicate stage levels or duplicate transition edges are invalid.

## Visual authority

A learner Companion references its Species plus materialization level. Runtime resolves the visual from the published species version and current level. A visual asset change after publish requires a new version/revision; historical materialization events must remain reproducible.

F0 may store the contract temporarily inside the existing pinoria_companion_species.metadata_json.catalogV1 envelope while the dedicated persistence migration is sequenced after active WARD migrations. This is a transport-compatible bridge, not permission to let arbitrary metadata become runtime authority.

## Publish safety

- DRAFT may be edited.
- ACTIVE remains immutable under existing species guards.
- ARCHIVED remains immutable.
- Activation fails closed if catalog validation fails.
- A stage visual must be a non-empty canonical asset key.
- Unsupported transition requirement kinds fail closed.

## Existing runtime reconciliation

Current runtime supports materialization Lv1 -> Lv2 and Lv2 -> Lv3 only. Existing readiness semantics remain governed by PNR-COMP-READY until F1 explicitly replaces them:

- Lv1 -> Lv2: 2 Fruit feeds.
- Lv2 -> Lv3: 5 Fruit feeds plus WATER_SIGIL.
- Lv3+ readiness remains undefined and must not be inferred from F0 catalog data.

F0 can catalog later stages now, but runtime MUST NOT advance into an unsupported stage merely because it exists in content.

## BO surface

Canonical BO route remains /bo/pinoria-companions. The F0 surface should use a full-page species list and a detail editor supporting:

- identity;
- egg/sigil/presentation assets;
- stage visual stack;
- transition requirements preview;
- lifecycle status;
- publish validation.

Egg granting remains a separate learner operation and is not part of F0 authoring.
