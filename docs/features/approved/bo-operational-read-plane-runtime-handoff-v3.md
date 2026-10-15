---
title: BO School Students F2 Runtime Handoff v3
document_type: IMPLEMENTATION_HANDOFF
feature_id: bo-operational-read-plane
feature_code: PLT-BO
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved BO Operational Read Plane, F1 shell foundation and Founder-approved F2 SCHOOL Students increment
parent_spec: docs/features/approved/bo-operational-read-plane.md
supplement: docs/features/approved/bo-operational-read-plane-school-students-f2.md
---

# BO School Students F2 Runtime Handoff v3

## Purpose

Authorize the bounded Team implementation that adds the Founder-approved `SCHOOL` manager responsibility and materializes the approved Students workspace while preserving every existing domain and Access authority boundary. F1 shell behavior remains canonical; F2 changes responsibility composition and one child workspace only.

## Scope

From current `pino-team-os` main:

- add `School` as a canonical BO responsibility;
- move the existing learner destination to `School > Students` without changing `/bo/learners`;
- expose `Subscriptions` and `Schedule` as disabled reserved slots;
- present existing PLT-DELIVERY BO routes under the `Classes` manager mental model;
- replace the existing Learners page presentation with the Founder-approved Students split-view workspace;
- consume existing private Core-backed learner directory, lifecycle and delivery catalog facades;
- extend the existing learner-directory GET with bounded descending keyset pagination over immutable canonical StudentId, using exclusive beforeStudentId from the prior page last ID; traversal is eventually consistent and concurrent inserts are refresh-visible;
- keep Students read-only; owner operations remain in independently governed Subscription, Enrollment/Class and Identity credential surfaces and may only be deep-linked from Students.

## Approved responsibility mapping

```text
Workspace
  Hôm nay
School
  Students
  Subscriptions -> reserved
  Classes -> Lớp đang chạy | Sessions | Registrations | Activation
  Schedule -> reserved
Operations
  Open Studio
Learning
  Programs & Syllabus
  Practice
Workforce
  Staff
  Schedule & Time
Pinoria
  Economy | Collection
System
  Access | Policies | Audit
```

Moving Learners/Delivery presentation under School changes no route, API, permission, validation or audit authority. Reserved slots remain non-interactive.

## Non-goals

No new Core route, schema, migration, permission, Access policy, business policy, domain search, cross-domain mutation, mock production dashboard, production deploy, DNS change, binding change, D1/R2 mutation, or feature ownership transfer. After this authority is canonical, a separate Core runtime packet may make exactly two read-only compatibility changes: (1) add the F2 descending-keyset contract to the existing learner-directory GET over immutable StudentId with exclusive beforeStudentId; and (2) correct the existing lifecycle GET Guardian/contact projection so it filters by status = ACTIVE plus the canonical half-open effective interval. The Guardian correction may change read filtering only; Guardian command, persistence, and lifecycle mutation semantics remain out of scope. Offset pagination is not authorized. No other Core runtime expansion is authorized.
## Access and trust boundary

The existing BO server layout must complete canonical `authorizeBoShell` before rendering the client presentation shell. The client shell may determine active navigation from the URL only; it may not infer entitlement from visible navigation or call domain APIs to decide access.

All existing page/API authorization remains unchanged. Direct URLs must continue to fail closed even when a navigation item is hidden, disabled or absent.

## Home data rule

The Founder-reviewed D1 snapshot is UX evidence only and must not ship as runtime data. Runtime Students consumes canonical private BO reads. The existing learner directory remains bounded to 200 rows per request and may gain only the F2 descending-keyset contract: StudentId DESC with exclusive beforeStudentId equal to the prior page last ID. Team must reject cursor non-advancement. Traversal is explicitly eventually consistent, not snapshot-isolated; concurrent inserts may require refresh and F2 must not present snapshot-complete directory KPIs from a multi-page traversal. Đang học is exactly activeSubscriptions > 0; Chưa active is exactly activeSubscriptions == 0; Tất cả applies no Subscription-count predicate. Student status and House Membership remain context, not hidden filter inputs. Low Service Unit balance or missing Class placement may be shown inside the selected lifecycle; aggregate queues require a separately governed owner projection.

## Module boundary

- Canonical global navigation definition: Team BO presentation code.
- Canonical shell component: Team shared shell primitives, BO-specific composition.
- TOS shell stays independent; no BO page-level composition enters `TosShell`.
- Feature pages remain owned by their existing slices and continue using their current data clients and mutation contracts.

## Persistence, lifecycle and concurrency

NOT_APPLICABLE to F2 presentation. No domain state or lifecycle is introduced and no persistence changes are authorized.

## Errors and observability

The shell must not mask child-page loading/error states, service request IDs, authorization denials or canonical failures. Route-only command navigation has an honest empty result when nothing matches.
## Required tests

- BO layout still authorizes before rendering the shell.
- Global responsibility labels include Founder-approved `School` and keep reserved slots disabled.
- `/bo/learners` remains canonical and fail-closed.
- Students runtime imports no local review snapshot.
- Directory loading/search/filter and lifecycle loading/error/empty states are tested.
- A 201-Student fixture proves descending keyset pagination reaches the 201st Student without duplicates for a stable dataset; a non-advancing beforeStudentId cursor fails closed, and concurrent inserts are documented as refresh-visible rather than snapshot-guaranteed.
- Selected lifecycle renders Subscription balance, Enrollment/Class context, Guardian and Membership state from existing facades; Guardian/contact projection preserves the canonical owner predicate `status = ACTIVE` plus the half-open effective interval and never reinterprets `ENDED` relationships.
- Students exposes no embedded business write controls; owner operations are links to independently governed surfaces only.
- Enrollment transfer is never emulated inside Students.
- Playwright desktop, 1366x768 and 390px smoke proves no horizontal overflow.
- Full Team tests, typecheck, lint and production build pass.

## Release classification

F2 is presentation plus two bounded read-only Core compatibility extensions: learner-directory keyset pagination and lifecycle Guardian/contact effective-time filtering. It does not change authentication, authorization policy, domain mutation, schema or production configuration. Production promotion requires current Jira release Job + PAP-185/applicable Directive authority; merge or green CI never implies release authorization.

## Rollout and rollback

Roll forward only the exact independently audited Team artifact after merge readiness. Rollback is source rollback to the prior Team shell because there is no migration or data compatibility window.

## Stop conditions

Stop if implementation requires weakening `authorizeBoShell`, inventing production data, creating a competing permission check, moving a domain command into PLT-BO, adding another global responsibility without Founder approval, synthesizing Enrollment transfer in the browser, or coupling BO navigation to TOS bottom navigation.

## Definition of Done

Core F2 authority and v3 handoff are coherent; Team source materializes `School > Students` on the canonical `/bo/learners` route; prototype-only snapshot runtime is absent; required validations and independent PRE-MAIN audit report no unresolved P0/P1; the pair is merge-ready; no production mutation occurred.

## Dependencies and prerequisites

- `PLT-ACCESS` BO surface authorization remains available and unchanged.
- Current Team BO feature routes and private Core facades remain canonical domain consumers.
- Founder-ratified F1 surface increment is the presentation authority for this packet.

## Lifecycle and time

No business lifecycle is introduced. Route active state reflects the current request URL only. Business date/time remains owned by the child feature that renders it.

## Mutation safety, idempotency, and concurrency

NOT_APPLICABLE to F2 composition. Existing child feature commands retain their own idempotency, optimistic concurrency and transaction contracts.

## Audit and provenance

No domain audit event is emitted for navigation. Core governance history, exact Team source SHA, CI and independent PRE-MAIN review provide presentation-change provenance.
## Policy and configuration implications

`INVARIANT`: responsibility-oriented BO groups, contextual subnavigation, TOS/BO separation, presentation-not-authorization and no prototype data as production truth.

`POLICY`: NOT_APPLICABLE. F2 creates no Founder-configurable business policy.

`DEPLOYMENT_CONFIG`: BO host, Cloudflare Access, service bindings and release settings are unchanged.

## Validation commands

Core: `npm run features:index` and `npm run verify:feature-contracts` before exact-candidate audit.

Team: focused BO shell/boundary tests, `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`, plus browser smoke for desktop and narrow-screen navigation.

## Rollout and rollback safety

No migration or data compatibility window exists. Production rollback is exact Team source rollback to the previously serving shell; promotion still requires the normal governed release path and explicit authorization.
## Implementation stop conditions

Stop if implementation requires another global responsibility beyond the approved `School` responsibility, weakened BO authorization, invented production data, a competing permission check, a cross-domain command owned by PLT-BO, or BO/TOS page-composition coupling.

## Independent audit

A fresh reviewer must compare the approved F2 increment and v3 handoff against the exact Core/Team diffs and tests. Review must explicitly verify SCHOOL is composition only, source-domain authority remains intact, reserved slots are honest, Students uses canonical private reads, no snapshot truth ships, transfer is canonical or unavailable, `authorizeBoShell` ordering is unchanged, TOS remains separate, and no unresolved P0/P1 exists.
