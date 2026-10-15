---
title: BO Surface Foundation F1 Runtime Handoff v2
document_type: IMPLEMENTATION_HANDOFF
feature_id: bo-operational-read-plane
feature_code: PLT-BO
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved BO Operational Read Plane spec and Founder-ratified F1 surface increment
parent_spec: docs/features/approved/bo-operational-read-plane.md
supplement: docs/features/approved/bo-operational-read-plane-surface-f1.md
---

# BO Surface Foundation F1 Runtime Handoff v2

## Purpose

Authorize the bounded Team implementation that replaces the accumulated BO route-list shell with the Founder-ratified canonical BO responsibility frame while preserving every existing domain and Access authority boundary.

## Scope

From current `pino-team-os` main:

- materialize the approved global responsibility groups;
- centralize those groups in one BO navigation definition;
- move route-detail choices into contextual subnavigation;
- make active responsibility route-aware;
- add route-only command navigation;
- collapse the sidebar to a responsive drawer on narrow screens;
- preserve canonical Core-backed Home data and all existing feature pages.
## Approved responsibility mapping

```text
Workspace
  Hôm nay
Operations
  Learners
  Delivery -> Lớp đang chạy | Sessions | Registrations | Activation
  Open Studio
Learning
  Programs & Syllabus
  Practice
Workforce
  Staff
  Schedule & Time
Pinoria
  Economy -> Wish | Activity
  Collection -> current integrated collection surfaces
System
  Access -> Users | Roles
  Policies -> reserved until the owning surface integrates
  Audit
```

A reserved but unavailable slot must be visibly non-interactive. It must not create a fake API, permission, policy, or local persistence model.

## Non-goals

No new Core endpoint, schema, migration, permission, Access policy, business policy, domain search, cross-domain mutation, mock production dashboard, production deploy, DNS change, binding change, D1/R2 mutation, or feature ownership transfer.
## Access and trust boundary

The existing BO server layout must complete canonical `authorizeBoShell` before rendering the client presentation shell. The client shell may determine active navigation from the URL only; it may not infer entitlement from visible navigation or call domain APIs to decide access.

All existing page/API authorization remains unchanged. Direct URLs must continue to fail closed even when a navigation item is hidden, disabled or absent.

## Home data rule

The local reviewed prototype contained illustrative operational metrics solely to validate hierarchy and density. Those literals are review evidence, not authority. Runtime Home continues to consume canonical private BO reads. Richer attention, staffing, acquisition or Pinoria projections require separately governed owner contracts before they may appear as production truth.

## Module boundary

- Canonical global navigation definition: Team BO presentation code.
- Canonical shell component: Team shared shell primitives, BO-specific composition.
- TOS shell stays independent; no BO page-level composition enters `TosShell`.
- Feature pages remain owned by their existing slices and continue using their current data clients and mutation contracts.

## Persistence, lifecycle and concurrency

NOT_APPLICABLE to F1 presentation. No domain state or lifecycle is introduced and no persistence changes are authorized.

## Errors and observability

The shell must not mask child-page loading/error states, service request IDs, authorization denials or canonical failures. Route-only command navigation has an honest empty result when nothing matches.
## Required tests

- BO layout still authorizes before rendering the shell.
- Global responsibility labels are frozen to the Founder-approved map.
- Raw detail routes do not re-expand the global sidebar into route inventory.
- Contextual child routes remain reachable from the active responsibility.
- `Policies` remains disabled until an integrated owner route exists.
- BO command navigation contains routes only and calls no business API.
- TOS source contains no BO shell/page-level composition.
- Desktop and narrow-screen browser smoke prove sidebar, drawer and command navigation.
- Full Team tests, typecheck, lint and production build pass with no new errors.

## Release classification

F1 is source/presentation-only and does not itself change authentication, authorization, domain mutation, schema or production configuration. Production promotion requires current Jira release Job + PAP-185/applicable Directive authority; merge or green CI never implies release authorization.

## Rollout and rollback

Roll forward only the exact independently audited Team artifact after merge readiness. Rollback is source rollback to the prior Team shell because there is no migration or data compatibility window.

## Stop conditions

Stop if implementation requires weakening `authorizeBoShell`, inventing production data, creating a competing permission check, moving a domain command into PLT-BO, adding a new global responsibility without Founder approval, or coupling BO navigation to TOS bottom navigation.

## Definition of Done

Core F1 authority and v2 handoff are coherent; Team source replaces the canonical BO shell with the ratified frame; prototype-only route is removed; required validations and independent PRE-MAIN audit report no unresolved P0/P1; PRs are merge-ready; no production mutation occurred.
## Dependencies and prerequisites

- `PLT-ACCESS` BO surface authorization remains available and unchanged.
- Current Team BO feature routes and private Core facades remain canonical domain consumers.
- Founder-ratified F1 surface increment is the presentation authority for this packet.

## Lifecycle and time

No business lifecycle is introduced. Route active state reflects the current request URL only. Business date/time remains owned by the child feature that renders it.

## Mutation safety, idempotency, and concurrency

NOT_APPLICABLE to F1 shell composition. Existing child feature commands retain their own idempotency, optimistic concurrency and transaction contracts.

## Audit and provenance

No domain audit event is emitted for navigation. Core governance history, exact Team source SHA, CI and independent PRE-MAIN review provide presentation-change provenance.
## Policy and configuration implications

`INVARIANT`: responsibility-oriented BO groups, contextual subnavigation, TOS/BO separation, presentation-not-authorization and no prototype data as production truth.

`POLICY`: NOT_APPLICABLE. F1 creates no Founder-configurable business policy.

`DEPLOYMENT_CONFIG`: BO host, Cloudflare Access, service bindings and release settings are unchanged.

## Validation commands

Core: `npm run features:index` and `npm run verify:feature-contracts` before exact-candidate audit.

Team: focused BO shell/boundary tests, `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`, plus browser smoke for desktop and narrow-screen navigation.

## Rollout and rollback safety

No migration or data compatibility window exists. Production rollback is exact Team source rollback to the previously serving shell; promotion still requires the normal governed release path and explicit authorization.
## Implementation stop conditions

Stop if implementation requires a new global responsibility, weakened BO authorization, invented production data, a competing permission check, a cross-domain command owned by PLT-BO, or BO/TOS page-composition coupling.

## Independent audit

A fresh reviewer must compare the approved F1 increment and v2 handoff against the exact Core/Team diffs and tests. Review must explicitly verify the responsibility map, contextual route treatment, disabled unavailable slots, command-navigation-only boundary, `authorizeBoShell` ordering, TOS separation, removal of prototype runtime, and absence of mock production truth. Any unresolved P0/P1 holds merge readiness.
