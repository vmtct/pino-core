---
title: Legacy Snapshot — Syllabus
feature_kind: LEGACY_SNAPSHOT
spec_status: SUPERSEDED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Reconstructed from current code and accepted ADRs; founder review required
surfaces: pino-team-os, pino-web
related_adrs: 0008, 0009
code_modules: src/modules/catalog, src/modules/media, src/transport/founder/founder-transport.ts
---

# Syllabus

> Historical current-state evidence only. Current Syllabus rows/schema are disposable under ADR 0029 and are not greenfield implementation authority. Future curriculum definition remains governed by `learner-journey` plus a later technical handoff. The recorded `IMPLEMENTED` status remains current-runtime evidence.

## Intent

Provide one canonical lesson/content master for a curriculum week of a Path and control what lesson information can be published to public Session surfaces.

## Behavior

- Founder can create and edit Syllabus entries.
- Current model allows one Syllabus per `(path_program_id, curriculum_week)`.
- Syllabus stores title, descriptions, skill summary, keywords, age range, publication state, and canonical media references.
- Founder can upload thumbnail and cover media for an existing Syllabus.

## Domain Rules

- Draft or archived Syllabi are not exposed through public Session reads.
- Public media must resolve from ready canonical media assets.
- Internal keywords/facilitation details are not automatically public fields.
- Media bytes live in R2 while D1 stores provider-neutral metadata.

## UX Implications

Founder Ops should clearly separate editorial content from publication status and show uploaded media previews.

## Acceptance Criteria

- Founder can save a draft Syllabus and later publish it.
- A published Syllabus can be selected when materializing a Session for the same Path.
- Thumbnail/cover uploads persist canonical media references and render through the public asset URL.
