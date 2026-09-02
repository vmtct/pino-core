---
title: BO Surface Foundation F1
document_type: FEATURE_INCREMENT
feature_id: bo-operational-read-plane
feature_code: PLT-BO
spec_status: APPROVED
implementation_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-ratified BO frame review on 2026-09-02
parent_spec: docs/features/approved/bo-operational-read-plane.md
surfaces: pino-team-os
---

# BO Surface Foundation F1

## Intent

Extend the existing `PLT-BO` foundation from the canonical operational read plane into the canonical Back Office presentation contract without creating a second BO feature identity.

F1 owns BO shell composition and information architecture only. It does not absorb feature data, commands, validation, permissions, persistence, policy ownership, or audit semantics.

## Founder-ratified product doctrine

BO is the desktop-first management/control surface for the whole PINO House operation. Global navigation is organized by durable business responsibility rather than by implementation slice or raw route inventory.
## Canonical responsibility map

Global BO groups are:

- `Workspace` — `Hôm nay` as the orientation and attention entry point.
- `Operations` — Learners, Delivery, Open Studio.
- `Learning` — Programs & Syllabus, Practice.
- `Workforce` — Staff, Schedule & Time.
- `Pinoria` — Economy, Collection.
- `System` — Access, Policies, Audit.

Feature-level routes such as Sessions, Registrations, Wish, Roles, or future collection tools are contextual subnavigation under one of these responsibilities. They do not become new global sidebar responsibilities merely because a route exists.

A canonical responsibility slot may be visible but non-interactive when its owning feature surface has not yet integrated. The shell must never fabricate backend truth to make that slot appear complete.

## Canonical shell behavior

- Persistent grouped sidebar on desktop.
- Compact sticky global header containing current responsibility context and route-only command navigation.
- Global command navigation may search registered BO destinations; it is navigation, never domain search authority.
- Active responsibility expands contextual subnavigation when needed.
- Main workspace remains optimized for queues, tables, split views, forms and timelines.
- Responsive mode collapses the sidebar into a drawer and never imports TOS bottom-navigation semantics.
- Domain pages plug into the shell and retain their existing loading, empty, error and mutation contracts.
## Home hierarchy

`Hôm nay` answers orientation first: what canonical operational state exists now and where should the operator go next. It may compose read projections already authorized to `PLT-BO`, but F1 does not create an analytics warehouse or cross-domain command authority.

Prototype-only example counts, alerts, funnels, staffing ratios and Pinoria economy numbers are not production data and must not be copied into runtime as constants. Production Home remains backed by canonical Core reads and may gain richer attention projections only through their owning feature contracts.

## Authority boundaries

- `PLT-BO` owns BO presentation composition and the global responsibility map.
- Feature slices retain domain truth, commands, validation and page-level business workflows.
- `PLT-ACCESS` remains canonical authentication and authorization authority.
- Navigation visibility, active state, disabled state and command-palette presence never grant permission.
- TOS and BO remain distinct surfaces even while sharing lower-level neutral primitives.
- No mock or prototype state may become production truth.

## Team Surface Decision

```yaml
surface: BO
primary_device: DESKTOP
bo:
  sidebar_group: Workspace | Operations | Learning | Workforce | Pinoria | System
  subnavigation: contextual under the active responsibility
  primary_layout: QUEUE | TABLE | SPLIT_VIEW | FORM | TIMELINE
shared:
  permission_context: PLT-ACCESS remains authority; presentation is not authorization
  cross_domain_links: explicit deep links to owning feature surfaces
founder_layout_review: APPROVED
```