---
title: PINO House Syllabus Media Picker Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved bounded continuation for PSP-ART-SYL and PSP-LP-SYL authoring
---

# PINO House Syllabus Media Picker Runtime Handoff v1

Status: **IMPLEMENTED — PRE-INDEPENDENT-AUDIT**

## Purpose

Complete BO worksheet authoring for ArtChitect and Little Piner Block B without creating a shadow Media authority. PianoHouse and Little Piner Block C keep the existing exact published PSP-PIANO Practice Page picker.

## Scope

Core exposes a protected BO-only bounded worksheet Media capability: list selectable assets, ingest one file, and resolve a protected preview by canonical `MediaAssetId`. Team BO composes that capability into the existing Syllabus profile editor with upload, library selection, image/PDF preview, reorder/remove, and explicit upload error/retry state.

## Domain authority

Media remains owner of bytes, R2 storage, `MediaAssetId`, status, MIME, delivery class, and storage availability. Catalog profiles store ordered canonical IDs only. Team stores no media records and never exposes R2 object keys or bucket names as business authority.

## Selectable asset contract

Only assets that are `ready`, `PROTECTED_MEMBER`, and one of `application/pdf`, `image/png`, `image/jpeg`, `image/webp` are selectable. The bounded library may further restrict candidates to the configured protected-member media bucket so every displayed asset is previewable through the active binding. That restriction is a read-surface constraint, not a new identity rule.

## Upload and preview

Upload accepts one non-empty allowed file through the BO facade, then Core writes it through the canonical protected-member Media storage and returns opaque `MediaAssetId` plus bounded display metadata. Idempotent retry of the same command returns the same logical asset; reuse of one key for different bytes conflicts. Preview takes only `MediaAssetId`, re-validates selectable state/storage, resolves bytes server-side, and returns an inline no-store image/PDF response through BO.

## Access and trust

The browser calls only Team BO facade routes. Core requires BO surface entry and `catalog.learning.view` for list/preview and `catalog.learning.manage` for ingestion. The bounded library is Manager/global in this packet; exact owner-scoped profile save/publish authorization remains unchanged and is the final authority. UI visibility never grants access.

## Mutation safety and audit

No new Media persistence authority or migration is introduced. Ingestion uses deterministic replay evidence against existing canonical Media storage/metadata uniqueness and emits a canonical audit event. Profile revision/idempotency/publication behavior remains unchanged.

## Team Surface Decision

```yaml
surface: BO
primary_device: DESKTOP
tos:
  app_family: NONE
  entry_context: null
  footer_items: []
  theme: null
  primary_action: null
  capture_requirements: null
bo:
  sidebar_group: Learning
  subnavigation: Syllabus
  primary_layout: SPLIT_VIEW
shared:
  permission_context: catalog.learning.view/manage plus existing owner-scoped profile permissions
  cross_domain_links: Core Media; PSP-PIANO Practice Page picker
founder_layout_review: APPROVED
```

## Required UX

ArtChitect: rich lesson content, Họa cụ tags, and ordered worksheets with Upload or Choose from Media Library. Little Piner: A learning brief, B same worksheet picker, C existing exact published Practice Page picker. PianoHouse remains the existing exact published Practice Page picker. Upload state must distinguish idle/uploading/success/error and preserve retry evidence. Worksheet order and removal must be explicit.

## Tests and validation

Cover Core candidate filtering, PDF/image ingest, replay, conflicting replay, invalid MIME/state/class, preview availability, no object-key leakage, BO facade auth/forwarding, editor selection/reorder/remove/retry, profile save/publish, typecheck/build, and Playwright BO authoring on mobile-width review. Existing ArtChitect, PianoHouse, Little Piner Art/Piano profile tests remain green.

## Non-goals

No generic Media CMS, folder management, delete/archive UI, public media delivery, Team-side storage, new R2 authority, Delivery Session binding, TOS curriculum projection, independent audit, merge, or deployment.

## Stop condition

Stop at PRE-INDEPENDENT-AUDIT with separate Core and Team PRs, exact heads, local validation evidence, and dependency order recorded.
