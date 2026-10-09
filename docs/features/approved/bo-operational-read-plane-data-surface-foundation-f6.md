---
title: BO Data Surface Foundation F6
document_type: FEATURE_INCREMENT
feature_id: bo-operational-read-plane
feature_code: PLT-BO
spec_status: APPROVED
implementation_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder approval of PAP-404 interactive prototype and PAP-382 Foundation V1 plan on 2026-10-09, completed before PAP-383 production implementation
parent_spec: docs/features/approved/bo-operational-read-plane.md
surfaces: pino-team-os
---

# BO Data Surface Foundation F6

## Intent

Establish one reusable Back Office data-surface interaction grammar for canonical collection/read planes without moving domain truth, lifecycle authority, permissions, persistence, validation, or audit ownership into `PLT-BO`.

The approved Foundation V1 composition is:

`Page header -> View toolbar -> Grid -> Pagination -> optional side detail`

This increment copies an interaction grammar, not a third-party visual system. It preserves PINO-owned presentation and the existing BO shell.

## Foundation V1 contract

Eligible BO collection/read surfaces may compose a shared presentation primitive with:

- dense semantic table/grid rendering with typed column definitions;
- search, active filter chips, filter affordance, sort affordance and column affordance in one shared toolbar;
- deterministic URL-backed search/filter/sort/page state so refresh and deep links preserve the current view;
- explicit server-capable pagination with bounded page size, result range and previous/next controls;
- sticky header and optional sticky identity column;
- canonical-ID treatment with truncation/title/copy affordance;
- shared status/badge rendering;
- optional keyboard-focusable row opening and optional side detail peek;
- shared loading, empty, filtered-empty, stale/refetch, error and permission-denied presentation states;
- semantic accessibility and focus behavior suitable for desktop operator work.

The primitive renders projections and dispatches caller-provided presentation callbacks only. It does not own domain commands or decide business authorization.

## URL-state invariant

URL state is a view contract, not business state. Controlled interactions must remain responsive while navigation is in flight: rapid local interaction may use an optimistic presentation buffer, but the canonical settled state reconciles to the router URL. Intermediate stale URL commits must not overwrite newer operator input. Reload/deep-link parsing remains deterministic and bounded.

## Authority boundaries

- `PLT-BO` owns the reusable data-surface presentation grammar and its neutral state/pagination contracts.
- Child/domain features continue to own API shape, query semantics, business filters, lifecycle, mutation, authorization, validation, idempotency, persistence and audit.
- Grid sorting/filtering/pagination may call domain-provided server capabilities but cannot invent unsupported server semantics.
- Visible columns, status labels, selection and row actions never grant permission.
- Side detail is presentation composition only; command authority remains with the owning feature.
- Generic inline editing, destructive bulk mutation and aggregate business calculations are not authorized by Foundation V1.

## Surface applicability

Foundation V1 is intended for conventional collection/read surfaces such as Running Classes, catalogs, audit/event lists, directories and operational queues.

Specialized matrices/editors remain specialized. In particular, the Workforce weekly schedule matrix may inherit shared page/header/filter/status/error tokens but is not required to become a generic data grid.

Transaction/configuration screens remain forms/editors; only their genuine collection/list portions may adopt this grammar.

## Founder-approved reference cases

The PAP-404 approval exercised three representative cases before production implementation:

1. Running Classes — dense read-only table.
2. Students — grid plus side detail peek.
3. Audit — high-volume read plane with bounded pagination/filtering.

These cases freeze the Foundation V1 interaction language; later migrations map domain schema into the shared grammar rather than independently redesigning it.

## Non-goals

No new Core route, schema, migration, permission, BO entitlement, domain search authority, cross-domain command, analytics warehouse, saved-view persistence, generic inline editing, generic bulk mutation, grouping, virtualization, or production release authority is created here.

Advanced column resize/reorder/show-hide, saved views, multi-sort/grouping, safe bulk actions, inline editing, aggregates and virtualization require separately governed later scope.

## Team Surface Decision

```yaml
surface: BO
primary_device: DESKTOP
bo:
  sidebar_group: inherited from the owning child feature
  subnavigation: inherited from the owning child feature
  primary_layout: TABLE | SPLIT_VIEW
shared:
  permission_context: PLT-ACCESS and the owning feature remain authority; presentation state is never authorization
  cross_domain_links: explicit deep links only when already authorized by the owning feature
founder_layout_review: APPROVED
```

## Definition of Done

The neutral shared primitive can implement the approved PAP-404 language without domain-specific lifecycle logic; URL state is deterministic and race-safe; standard states/accessibility/visual coverage exist; the first user-visible migration can consume it without page-specific table mechanics; and independent PRE-MAIN review reports no unresolved P0/P1.
