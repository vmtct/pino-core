---
title: BO Surface Foundation F1 Prototype Authority
document_type: UX_PROTOTYPE_AUTHORITY
feature_id: bo-operational-read-plane
feature_code: PLT-BO
spec_status: APPROVED
implementation_status: PROTOTYPE_ONLY
canonical_repo: pino-core
authority: Founder-approved continuation on 2026-09-02 to explore the canonical BO frame before final layout ratification
parent_spec: docs/features/approved/bo-operational-read-plane.md
surfaces: pino-team-os
---

# BO Surface Foundation F1 — Prototype Authority

## Intent

Extend the existing `PLT-BO` foundation from the operational read plane into a coherent Back Office presentation contract without creating a second BO feature identity.

This packet authorizes a **local-only interactive prototype** for Founder review. It does not yet authorize replacement of the production `BoShell`, production routing, permissions, APIs, persistence, or deployment.

## Product doctrine

BO is the management/control surface for the whole PINO House operation. It should organize work by durable business responsibility rather than by implementation slice or raw route inventory.

The prototype should optimize for fast founder/ops scanning, low context switching, dense desktop work, and clear action ownership while remaining responsive for occasional tablet/mobile access.
## Prototype IA hypothesis

The local frame should test these durable responsibility groups:

- `Home` — today/attention/health overview, not a duplicate analytics warehouse.
- `Operations` — learners, Open Studio/acquisition, Delivery, Sessions and registrations.
- `Learning` — syllabus/content/practice administration and learning configuration.
- `Workforce` — staff, weekly planning and timekeeping.
- `Pinoria` — activity/reward economy, wardrobe, companion and Wish controls.
- `System` — users/roles, policy, audit and platform configuration.

The frame may regroup existing routes under these labels for review, but route movement itself is not authorized until Founder ratifies the result.

## Shell contract under review

- Desktop-first persistent sidebar with one active responsibility context.
- Compact global header for center/time context, search/command entry and operator identity.
- Main workspace prioritizes queues, tables, split views and forms over decorative dashboards.
- Home answers `what needs attention today?` before showing secondary metrics.
- A narrow attention rail is permitted when it materially reduces navigation.
- Responsive mode must collapse navigation without importing TOS bottom-navigation semantics.
- Domain screens plug into shell primitives; they do not redefine global BO navigation locally.
## Authority boundaries

- `PLT-BO` owns presentation composition only for the BO shell/IA layer.
- Feature slices retain domain truth, commands, validation, permission keys and audit semantics.
- `PLT-ACCESS` remains canonical authentication/authorization authority.
- Navigation visibility is never permission authority.
- TOS and BO remain distinct surfaces even when sharing components below page-composition level.
- No local mock/prototype state may become production truth.

## Team Surface Decision

```yaml
surface: BO
primary_device: DESKTOP
bo:
  sidebar_group: responsibility-oriented grouped navigation
  subnavigation: contextual and feature-owned inside the global frame
  primary_layout: QUEUE | TABLE | SPLIT_VIEW | FORM | TIMELINE
shared:
  permission_context: PLT-ACCESS remains authority; shell visibility is UX only
  cross_domain_links: explicit deep links to owning feature surfaces
founder_layout_review: PENDING
```

## Review gate

After local review, Founder must explicitly ratify or amend the global responsibility groups, Home hierarchy, shell density and responsive behavior before a v2 runtime handoff may replace the canonical production `BoShell`.