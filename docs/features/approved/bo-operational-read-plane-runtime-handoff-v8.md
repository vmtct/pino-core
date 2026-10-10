---
title: BO Data Surface Foundation F6 Runtime Handoff v8
document_type: IMPLEMENTATION_HANDOFF
feature_id: bo-operational-read-plane
feature_code: PLT-BO
spec_status: APPROVED
implementation_status: IMPLEMENTING
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved BO Operational Read Plane, F1 shell foundation and Founder-approved F6 Data Surface Foundation
parent_spec: docs/features/approved/bo-operational-read-plane.md
supplement: docs/features/approved/bo-operational-read-plane-data-surface-foundation-f6.md
---

# BO Data Surface Foundation F6 Runtime Handoff v8

## Purpose

Authorize the bounded `pino-team-os` implementation of the Founder-approved shared BO Data Grid Foundation V1 used by PAP-383. This handoff is additive to v7: the exact JCS-01 Student Intake neutralization scope, guards, and authority in `bo-operational-read-plane-runtime-handoff-v7.md` remain unchanged and are incorporated by reference. F6 adds only neutral presentation infrastructure; user-visible domain migrations remain independently governed Stories.

## Scope

From current `pino-team-os` main, implement a reusable BO data-surface primitive that provides:

- typed column definitions and neutral common cell helpers;
- dense semantic table/grid shell matching the approved PAP-404 language;
- shared toolbar contracts for search, filter and sort plus an optional caller-supplied Columns action slot; the primitive renders the Columns control only when a callback is supplied and does not implement column visibility, reorder or resize behavior;
- deterministic URL-backed search/filter/sort/page state with race-safe optimistic interaction and router reconciliation;
- explicit bounded server-capable pagination contracts;
- sticky header and optional sticky identity column;
- standard loading/empty/filtered-empty/error/permission/stale presentation states;
- canonical-ID/status/badge presentation helpers;
- optional keyboard row opening and reusable side detail peek;
- component/contract tests plus desktop visual-regression coverage.

The implementation may add neutral code under BO shared presentation/state modules. It may not change any domain API, query meaning, mutation or authorization contract.

## Non-goals

No Running Classes, Effects, Audit, Students, Staff, Access, Leads or other domain page migration is authorized by this handoff. No Core runtime route, schema, migration, permission, policy, D1/R2 mutation, generic inline edit, generic bulk command, saved-view persistence, analytics or production deployment is authorized.

## Dependencies and prerequisites

- Existing `PLT-BO` parent read-plane and Founder-approved F1 BO shell remain canonical.
- PAP-404 Founder approval is complete and freezes the Foundation V1 interaction language.
- Existing `PLT-ACCESS` and child-feature authorization remain unchanged.
- Domain pages may adopt this primitive only through their own governed migration scope.

## Module and ownership boundary

- Team BO shared presentation owns grid rendering, neutral URL-view state utilities and side-peek composition.
- Owning child features provide canonical data, server query semantics, result totals/cursors, business labels, row actions and detail content.
- Core and domain features remain authority for business truth and commands.
- The shared grid must not import domain services or encode feature-specific lifecycle decisions.

## Canonical model and contracts

The neutral primitive accepts caller-owned rows, stable row keys, typed column renderers, optional sort/filter callbacks, bounded pagination metadata/callbacks, standard load state, optional selected-row identity and optional row-open callback.

URL-view state consists only of neutral query/search, sort key/direction, page/page size and namespaced filter values. It is not persisted domain state.

## Persistence and migration

NOT_APPLICABLE. No schema, migration, seed, storage or backfill is authorized.

## Access and trust boundary

BO shell and each child feature continue to enforce canonical Access/domain permission server-side. Grid visibility, column visibility, selected row, URL parameters and side-peek state never grant authority. Permission-denied is a presentation state for an already-denied canonical request, not a client-side permission engine.

## Lifecycle and time

NOT_APPLICABLE to business lifecycle. URL interaction/navigation timing is presentation-only and must converge to the router URL without losing rapid operator input.

## Mutation safety, idempotency, and concurrency

The primitive performs no domain mutation. Caller-supplied actions remain under the owning feature. View-state updates must compose from the latest local interaction state while navigation is pending so a stale intermediate router commit cannot overwrite a newer search/filter/sort/page input. Settled external navigation must reconcile the local buffer to the URL.

## Audit and provenance

No domain audit event is emitted for grid/view interactions. Provenance is the approved F6 authority, exact Team candidate SHA, CI, PAP-404 approval receipt and independent PRE-MAIN audit.

## Policy and configuration implications

`INVARIANT`: one shared BO data-surface grammar, presentation-not-authorization, server-capable bounded pagination, deterministic URL view state, domain authority retained by owner features.

`POLICY`: NOT_APPLICABLE. No Founder-configurable business policy is introduced.

`DEPLOYMENT_CONFIG`: unchanged.

## Team Surface Decision

```yaml
surface: BO
primary_device: DESKTOP
bo:
  sidebar_group: inherited from owning feature
  subnavigation: inherited from owning feature
  primary_layout: TABLE | SPLIT_VIEW
shared:
  permission_context: existing PLT-ACCESS plus owning feature authorization remains authoritative
  cross_domain_links: inherited only from owning feature
founder_layout_review: APPROVED
```

## Errors and observability

Use shared human-readable loading/empty/error/permission states. Do not surface raw parser/backend exception strings as normal operator UI. Preserve owning feature request/correlation diagnostics where supplied; the primitive must not mask canonical failures.

## Required tests

- neutral URL parse/write/reset behavior is deterministic and preserves unrelated query parameters;
- rapid controlled search interaction cannot lose characters while router navigation is pending;
- settled external navigation reconciles optimistic state;
- sticky header/identity-column behavior is covered;
- keyboard-focusable row open and each supplied named toolbar control are covered;
- loading/empty/error/permission states render shared semantics;
- approved desktop visual baseline is covered;
- typecheck, lint and production build pass with no new PAP-383 warnings/errors.

## Validation commands

Core governance: `npm run features:index`, `npm run verify:feature-contracts`, `git diff --check`, exact-head CI and independent PRE-MAIN audit of the governance candidate.

Team implementation: focused Data Grid unit/contract tests, `npm run typecheck`, `npm run lint`, focused Playwright, `npm run build`, exact-head PR Validation and independent PRE-MAIN audit against current canonical Core authority.

## Release risk classification

Class A. This slice is presentation-only neutral infrastructure with no authentication/authorization policy change, schema/migration, persistence, domain mutation, service binding, secret, deployment configuration or production data operation. Production promotion still requires normal `PLT-RELEASE` authority.

## Rollout and rollback safety

No data compatibility window exists. Source rollback removes the unused/shared primitive or reverts consuming pages after their separately governed migrations. This handoff authorizes no production deployment by itself.

## Implementation stop conditions

Stop if implementation requires a domain-specific business rule inside the primitive, client-side permission truth, a new Core route, schema/persistence, generic domain mutation, unbounded client-side fetch-all behavior, a new global BO navigation model, or deviation from the Founder-approved PAP-404 interaction language.

## Definition of Done

The exact PAP-383 Team candidate implements the F6 neutral contract; targeted tests, typecheck, lint, build and visual regression are green; URL-state rapid-input regression is covered; independent PRE-MAIN review reports no unresolved P0/P1; and no domain/runtime/Production authority has been expanded.

## Independent audit

A fresh reviewer must compare F6 + v8 against the exact Team candidate and tests, verify the primitive remains presentation-only, verify URL-state convergence cannot lose rapid input, verify domain permissions/business commands remain external, and report no unresolved P0/P1 before merge eligibility.
