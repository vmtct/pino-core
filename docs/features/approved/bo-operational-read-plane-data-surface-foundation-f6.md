---
title: BO Data Surface Foundation F6
document_type: FEATURE_INCREMENT
feature_id: bo-operational-read-plane
feature_code: PLT-BO
spec_status: APPROVED
implementation_status: IMPLEMENTING
foundation_review_status: COMPLETE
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
- search, active filter chips, filter affordance, sort affordance and an optional caller-supplied Columns action slot in one shared toolbar; the shared primitive renders that control only when a callback is supplied and owns no column-visibility, reorder or resize state;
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

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

- Canonical owner is `PLT-BO` for neutral BO data-surface presentation only; owning domain features remain authority for entities, IDs, projections, query semantics and commands.
- No new canonical entity, alternate identifier, persistence model, schema, adapter authority or cross-domain aggregate is introduced.
- Canonical IDs supplied by owning features are rendered unchanged; the shared primitive may format/truncate/copy them but cannot mint or reinterpret them.

### F2. Access Control, Actor Context, and Trust Zone

- Actors are already-authorized BO operators acting through the owning feature surface; F6 creates no new actor class, permission, scope or entitlement.
- Authentication, authorization, scope resolution and direct API enforcement remain with `PLT-ACCESS` plus the owning feature. Grid visibility, columns, filters, row selection, side detail and actions are presentation only and never authorization.
- The primitive receives only data/callbacks already admitted by the caller and must not broaden exposure, bypass server enforcement or infer hidden permissions from UI state.

### F3. Lifecycle and Time

NOT_APPLICABLE to domain lifecycle: F6 creates no business state or transition. URL-backed search/filter/sort/page state is presentation state only. Its ordering rule is latest-intent-wins so stale navigation completion cannot overwrite newer operator input; domain timestamps and timezone semantics remain owned by callers.

### F4. Mutation Safety, Idempotency, and Concurrency

- No business mutation, transaction, idempotency key, receipt or bulk-write contract is introduced.
- Presentation-state updates must be race-safe: rapid controlled input may use an optimistic local buffer, but settled state reconciles deterministically to the latest router URL.
- Caller-provided commands, inline edits and destructive bulk operations remain outside Foundation V1 and require their own governed authority.

### F5. Audit and Change Provenance

No domain mutation occurs, so F6 creates no new canonical audit event. Owning features retain mutation audit/provenance. Presentation diagnostics may preserve caller request/correlation identifiers but cannot fabricate business audit history.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- One shared BO data-surface grammar, deterministic URL view state, bounded pagination contract, neutral typed rendering, and strict separation between presentation and domain authority.

#### `POLICY`

NOT_APPLICABLE: no Founder-configurable business policy is introduced.

#### `OPERATIONAL_DECISION`

NOT_APPLICABLE: operators may change their current view state, but F6 records no business-operating decision.

#### `DEPLOYMENT_CONFIG`

NOT_APPLICABLE: F6 introduces no environment, secret, binding, hostname or deployment configuration.

### F7. Errors, Observability, and Operational Failure

- The primitive standardizes loading, empty, filtered-empty, stale/refetch, error and permission-denied presentation states but does not redefine domain error taxonomy.
- Caller-provided structured errors and correlation/request identifiers must remain traceable; raw transport/parser failures must not be promoted into business semantics.
- Sensitive data must not be added to client diagnostics by the grid layer.
- Dependency unavailability remains owned by the caller; the grid may render the bounded failure state but cannot fall back to another source of truth.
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
