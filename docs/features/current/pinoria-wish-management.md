---
title: Pinoria Wish Management Current State
document_type: FEATURE_SPEC
feature_code: PNR-WISH
feature_id: pinoria-wish-management
domain: PINORIA
spec_status: RECONSTRUCTED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Reconstructed current-state evidence; not future implementation authority
---

# Pinoria Wish Management Current State

## Purpose

Register the material Pinoria Wish capability that already exists across Core and PINO Team so delivery tooling can identify it independently from the broader House rollout.

## Reconstructed evidence

Current code contains Pinoria Wish domain/runtime behavior, Wish migrations, canonical permission keys including `pinoria.wish.view` and `pinoria.wish.draw`, and a Team BO route at `/bo/pinoria-wish`.

This registration does not claim the BO route is production-ready or that all Wish product behavior is fully specified. Delivery evidence remains separate.

## Boundary

This feature identity covers Wish/banner configuration and operational control surfaces plus their Core contracts. Migration numbers such as `0058` are implementation ordering, not feature identity.

## Governance status

Future material Wish behavior requires an approved feature spec and registered handoff. Until then this entry is `RECONSTRUCTED_ONLY`.