---
title: Legacy Snapshot — Pinoria Companion Management
document_type: FEATURE_SPEC
feature_code: PNR-COMP
feature_id: pinoria-companion-management
feature_kind: LEGACY_SNAPSHOT
domain: PINORIA
spec_status: RECONSTRUCTED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Reconstructed current-state evidence; not future implementation authority
---

# Pinoria Companion Management Current State

## Purpose

Register Companion management as a distinct current capability while preserving `PNR-COMP-READY` as the existing materialization-readiness feature.

## Reconstructed evidence

Current code contains Companion hatch, ritual, feed, and materialization behavior; canonical permissions include `pinoria.companion.hatch`, `pinoria.companion.ritual`, and `pinoria.companion.feed`; PINO Team contains `/bo/pinoria-companions`.

## Boundary

`PNR-COMP` identifies ongoing Companion management/control surfaces. `PNR-COMP-READY` remains the approved readiness contract for the previously governed materialization slice. The two must not be silently collapsed.

## Governance status

Future material Companion management behavior requires an approved feature spec/handoff. This reconstructed registration only lets entry tooling identify and audit the existing slice.