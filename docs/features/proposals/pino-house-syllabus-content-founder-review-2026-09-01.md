---
title: PINO House Syllabus Content Founder Review
feature_kind: REVIEW_PACKET
document_type: FOUNDER_REVIEW_PACKET
spec_status: REVIEW_ONLY
review_date: 2026-09-01
canonical_repo: pino-core
authority: Founder approval evidence for PSP-ART-SYL, PSP-PIANO-SYL, and PSP-LP-SYL; no runtime implementation authority
surfaces: pino-core, pino-team-os
---

# PINO House Syllabus Content — Founder Review Packet

## Review scope

This packet covers only the Founder-reviewed PINO House content shapes:

- `PSP-ART-SYL` / ArtChitect;
- `PSP-PIANO-SYL` / PianoHouse;
- `PSP-LP-SYL` / Little Piner interdisciplinary A+B+C profile.

`TPP-SYL` / Toppi is intentionally excluded because its final authoring UX/content semantics have not yet been reviewed in this pass.

## ArtChitect decision

One exact SyllabusVersion has one ArtChitect profile containing:

- one structured rich-content document;
- multi-value `Họa cụ` tags;
- one-or-more worksheet Media references required at publish time.

There is no generic Art lesson-block/timing authoring schema in the bounded v1 profile. Path/framework context comes from the parent curriculum identity; Media remains provider-neutral reference authority.

## PianoHouse decision

One exact SyllabusVersion has one PianoHouse profile containing exactly one required reference to an exact published `PSP-PIANO` Practice Page.

The relation does not copy Sheet/Worksheet media. `PSP-PIANO` retains authority for Practice Resource/version/page, Sheet, optional Worksheet, format, access, and player behavior.

There is no PianoHouse lesson-block, six-week-cycle, Journey-level, technique, notation, or sheet-geometry schema in this bounded profile.

## Little Piner ownership decision

Founder approves `PSP-LP-SYL` as the single owner of Little Piner content, authored once as one combined bundle:

- A = rich content + `Họa cụ` tags;
- B = one-or-more shared worksheet Media refs;
- C = exact published `PSP-PIANO` Practice Page ref.

TOS projection is context-specific without duplicating content:

- Art-facing context -> A+B;
- Piano-facing context -> B+C.

The bundle remains Session-level curriculum context; roster rows do not own learner-specific content copies.

## Rejected ownership models

The review rejects:

1. splitting Little Piner into separate Art A+B and Piano B+C profiles, because shared Block B would have duplicate publication authority;
2. putting Little Piner A/B/C fields into generic `PLT-SYLLABUS`, because the shared catalog intentionally excludes domain-specific payload unions;
3. copying published curriculum content into Session or learner rows, because Delivery/Participation are consumer truth rather than curriculum-content authority.

## TOS projection evidence

The reviewed production-shell prototype demonstrates a read-only `Lớp học` flow:

`today Session -> exact published SyllabusVersion -> projected content -> asset viewer/print`

The prototype also demonstrates:

- session selection with Path/room/learner count context;
- `Nội dung buổi học` and read-only `Học viên` tabs;
- one-tap preparation summary for rich content, worksheets, and Piano Sheet;
- mobile worksheet/sheet preview and print affordances;
- no TOS authoring or canonical mutation.

`READY` in the prototype means required published references resolved for presentation only; it is not a new business lifecycle state.

## Current dependency snapshot

At current main `fdff65a761f55a97abf7bae103b6495cf0a798a4`:

- `PLT-SYLLABUS` = `APPROVED / READY_FOR_IMPLEMENTATION`, not yet `LOCAL_INTEGRATED`;
- `PSP-PIANO` = `APPROVED / READY_FOR_IMPLEMENTATION`;
- `PSP-ART-SYL`, `PSP-PIANO-SYL`, and `PSP-LP-SYL` are Founder-approved as `APPROVED_NOT_IMPLEMENTATION_READY / NOT_READY`; no runtime authority is opened.

Therefore no domain-profile runtime implementation authority is opened by this packet.

## Resolved canonical ownership

`PSP-LP-SYL` is the Founder-approved single owner of Little Piner A+B+C. ArtChitect and PianoHouse remain separate owners for their own bounded profiles.

## Approved canonical state

Founder approves the bounded product contracts for `PSP-ART-SYL`, `PSP-PIANO-SYL`, and `PSP-LP-SYL`. All three are `APPROVED_NOT_IMPLEMENTATION_READY` and retain `handoffStatus=NOT_READY`. Runtime work must not begin until dependency gates and an explicit technical handoff are satisfied. `TPP-SYL` remains outside this approval and stays proposal-only.
