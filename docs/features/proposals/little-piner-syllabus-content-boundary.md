---
title: Little Piner Syllabus Content Boundary Decision
feature_kind: REVIEW_NOTE
document_type: BOUNDARY_REVIEW
spec_status: REVIEW_ONLY
canonical_repo: pino-core
authority: Founder-approved ownership boundary for PSP-LP-SYL; runtime authority remains governed by the feature spec/handoff
surfaces: pino-core, pino-team-os
related_adrs: docs/adr/0008-r2-media-foundation.md, docs/adr/0029-learner-delivery-greenfield-ontology.md, docs/adr/0030-piano-member-content-and-delivery-topology.md
---

# Little Piner Syllabus Content Boundary Decision

## Founder-approved composition

Little Piner is authored **once** as one combined content bundle attached to one exact SyllabusVersion:

- **Block A — Rich Content**: one structured rich-text document plus multi-value `Họa cụ` tags;
- **Block B — Shared Worksheets**: one or more worksheet Media references at publish time;
- **Block C — Piano Sheet relation**: one exact published `PSP-PIANO` Practice Page reference.

The letters A/B/C are Little Piner-local composition labels. They are not a global Syllabus grammar and are unrelated to Toppi A/B/C semantics.

## TOS projection
The same published bundle is projected differently by canonical runtime context:

- Little Piner Art-facing staff -> **A + B**;
- Little Piner Piano-facing staff -> **B + C**.

This is projection, not duplicated content. TOS does not author or mutate the bundle. UI visibility must be derived from canonical Session curriculum/Path + authorized Workforce/Access context and never substitutes for backend authorization.

Published content is Session-level curriculum context. Learner roster rows do not receive private copies of the bundle.

## Rejected ownership shortcuts

1. Art profile stores A+B while Piano profile stores B+C — rejected because Block B becomes duplicated authority and publication can diverge.
2. Generic `PLT-SYLLABUS` stores A/B/C — rejected because the shared catalog keeps domain-specific content outside its base schema.
3. TOS stores a Session copy of A/B/C — rejected because TOS is a consumer projection and Session is delivery truth, not curriculum-content authority.

## Canonical ownership decision

Founder approves **`PSP-LP-SYL` — Little Piner Syllabus Content** as the single owner of the interdisciplinary A+B+C profile.

`PSP-ART-SYL` remains ArtChitect-only. `PSP-PIANO-SYL` remains PianoHouse-only. Neither slice may absorb or duplicate Little Piner content.

The owning feature spec is `little-piner-syllabus-content.md`. Runtime implementation remains gated by its own handoff and dependencies.
