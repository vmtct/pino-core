---
title: Piner Home Scene F0 Read Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: piner-home-scene
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: F0 read-only implementation handoff subordinate to Piner Home Scene and ADR 0029
authority_note: This handoff specifies deterministic composition only; source domains retain business truth.
parent_spec: docs/features/approved/piner-home-scene.md
---

# Piner Home Scene F0 Read Runtime Handoff v1

## Purpose

Define the smallest deterministic Core-owned Home projection needed for the first canonical Piner loop:

`authenticated Parent -> authorized Student -> canonical candidate reads -> one primary action or safe neutral scene`

Home remains a read composition layer. It never creates Membership, Booking, Attendance, Journey, Collection, entitlement, or learner progress truth.

Founder approved the F0 scope reduction on **2026-08-29**: Priority 2 `FRESH_LEARNER_OUTCOME` is explicitly deferred until a canonical learner-visible outcome owner is implemented. The canonical full Home priority model remains unchanged, but F0 may implement Priorities 0, 1, 3, 4, and 5 now.

Current-main prerequisite audit is complete for that reduced F0 scope, so this handoff is **READY_FOR_IMPLEMENTATION** for the bounded read-only implementation described below.

## Scope

Under the Founder-approved reduced F0 scope, Implementation agent may implement:

1. a typed Home resolver for one authorized Student;
2. a private Parent/member transport route on `ParentMemberControlPlane`;
3. server-side Parent -> Student authorization per request;
4. bounded candidate adapters for recovery, confirmed physical touchpoint, Path continuation, Explore/return, and retained value;
5. deterministic priority and tie-break behavior;
6. explicit source-completeness/degraded handling;
7. one-primary-action output plus bounded secondary context;
8. tests proving the same canonical facts + policy version + evaluation time resolve identically.

Preferred private transport:

`GET /v1/member/students/:studentProfileId/home`

A later Piner BFF may expose:

`GET /api/piner/students/:studentProfileId/home`

The browser route and production binding remain separately gated.

## Non-goals

This handoff does not authorize:

- a persisted Home state machine or Home business table;
- Home-owned Booking, Session, Membership, Attendance, Journey, Collection, Open Studio, or entitlement state;
- frontend priority calculation;
- generic recommendation/ranking ML;
- notification/streak/gamification logic;
- automatic curation of raw Evidence into learner-visible outcomes;
- fabrication of passes, capacity, upcoming Sessions, progress, or next action from legacy/prototype/Notion data;
- a new staff Home administration surface;
- public Core ingress;
- schema migration, remote D1 mutation, deployment, binding, or production release.

## Dependencies and prerequisites

The reduced F0 scope requires current main to prove:

1. `member-authentication` provides the canonical full Parent session and Guardian-based Student authorization path;
2. `recurring-learning-commercial-spine` exposes the canonical current commercial/access read needed by Home;
3. `learner-journey` has an implementation-ready/available member projection for Path continuation, or the implementation scope is explicitly reduced by Founder decision;
4. delivery/participation/Open Studio source contracts used by Home are locally integrated and ADR-0029-aligned;
5. learner-visible outcome ownership/curation semantics are available if Priority 2 is included in the implementation slice;
6. Piner member-experience transport/composition boundary remains private and fail-closed.

Founder decision for F0: prerequisite 5 is intentionally removed from this implementation slice. Priority 2 is not treated as an unavailable source and therefore does not force F0 Home into `DEGRADED`. It is absent from the F0 resolver source set until a separately governed learner-visible outcome owner becomes available.

Fresh current-main audit on 2026-08-29 confirmed prerequisites 1-4 and 6 for the reduced slice: canonical Parent/Student authorization, recurring-learning commercial spine, PianoHouse-first Journey member read, Delivery/Participation/Open Studio foundations, and the private member control-plane boundary are locally available.

## Module and ownership boundary

Home owns only candidate composition, deterministic priority resolution, and the Home DTO.

Owning domains retain authority:

- Identity: Parent, Guardian relationship, Student identity;
- recurring-learning commercial spine: Subscription/Enrollment/access lifecycle;
- Delivery/Open Studio: dated occurrences, Booking/commitment, capacity/eligibility where applicable;
- Journey: Path-native progress and continuation;
- Collection/outcome owner: learner-visible curated outcomes and publication time;
- member content/Explore owners: eligible discovery or return opportunities.

Home consumes typed application read contracts. It must not import another module's D1 adapter or query another module's tables directly for convenience.

Piner renders Home; it never recomputes primary priority from raw source payloads.

## Canonical model and contracts

### Request

```ts
interface MemberHomeReadRequest {
  studentProfileId: StudentProfileId;
}
```

Parent identity comes only from the validated member session.

### Source candidate envelope

Every candidate adapter returns both data and completeness:

```ts
type SourceState = "COMPLETE" | "UNAVAILABLE";

interface HomeCandidateSource<T> {
  state: SourceState;
  candidates: T[];
  asOf: string;
}
```

`COMPLETE + []` means the canonical source successfully proved there is no candidate. `UNAVAILABLE` means absence is unknown and must never be treated as `[]`.

### Priority classes

Canonical v1 order from the parent spec:

0. `RECOVERY`
1. `CONFIRMED_PHYSICAL_TOUCHPOINT`
2. `FRESH_LEARNER_OUTCOME` — **reserved/deferred in F0; no candidate adapter is registered**
3. `PATH_CONTINUATION`
4. `EXPLORE_RETURN`
5. `RETAINED_VALUE`

The resolver returns at most one primary action.

### Safety rule for incomplete sources

The resolver may select a candidate at priority `P` only when every **registered source in the active resolver version** capable of producing a candidate with priority higher than `P`, plus the source producing the selected candidate, is `COMPLETE` for the same authorized Student/evaluation context.

For F0, Priority 2 is intentionally not registered. Its absence is an approved scope reduction, not source failure, so it does not block Priority 3+ resolution and must not be represented as `UNAVAILABLE`. When Priority 2 is later introduced, it becomes subject to the same completeness rule without changing the surrounding priority order.

If an unavailable source could legally outrank the proposed action, Home must not silently fall through to the lower-priority action. It returns a bounded neutral/degraded scene instead.

Example: if confirmed-touchpoint resolution is unavailable, Home may not present Journey continuation as confidently primary because a visit within four hours could exist.

### Home projection

```ts
type HomeSceneState = "READY" | "NEUTRAL" | "DEGRADED";

type HomeActionKind =
  | "RECOVERY"
  | "PHYSICAL_TOUCHPOINT"
  | "VIEW_FRESH_OUTCOME"
  | "CONTINUE_JOURNEY"
  | "EXPLORE_RETURN"
  | "VIEW_RETAINED_VALUE";

interface MemberHomeSceneProjection {
  state: HomeSceneState;
  student: {
    id: StudentProfileId;
    displayName: string;
  };
  primaryAction: HomePrimaryAction | null;
  nextTouchpoint: HomeTouchpointSummary | null;
  journey: HomeJourneySummary | null;
  recentOutcome: HomeOutcomeSummary | null; // always null in F0 while Priority 2 is deferred
  asOf: string;
  resolverVersion: string;
}

interface HomePrimaryAction {
  kind: HomeActionKind;
  reasonCode: string;
  target: HomeActionTarget;
  effectiveAt: string;
}
```

`HomeActionTarget` is a discriminated union of canonical target references from owning domains. It contains only references required to route/re-authorize the eventual action; it is not a generic arbitrary URL supplied by data.

UI copy may be mapped from stable semantic action/reason codes and canonical owner labels. The browser must not reinterpret source facts to choose a different action.

### Neutral state

If all required candidate sources are complete but no candidate applies, return `NEUTRAL` with `primaryAction: null`.

### Degraded state

If a required source is unavailable such that safe priority resolution is impossible, return `DEGRADED` with `primaryAction: null` and a bounded member-safe reason code. Do not expose internal service names, stack traces, or staff-only data.

## Deterministic eligibility and tie-breaks

Priority eligibility follows the approved parent-spec policy:

- confirmed/committed physical touchpoint may become primary only within 4 hours of canonical start time;
- `PENDING` is never promoted as confirmed;
- Priority 2 learner-visible outcome freshness remains reserved at 24 hours from owner publication/curation time, but no Priority 2 adapter is active in F0;
- active Path continuation remains Path-native;
- Explore/return must come from canonical owner eligibility/access state;
- retained value never implies current paid access.

Tie-break rules inside one priority class:

1. owner-provided canonical rank, when that owning contract explicitly defines one;
2. otherwise time semantics appropriate to the class: earliest upcoming start for physical touchpoints; newest learner-visible publication for fresh outcomes;
3. otherwise stable canonical target id as the final deterministic tie-break.

Home must not use browser order, array insertion order, random selection, or client timestamps.

## Persistence and migration

No Home persistence or migration is authorized.

Home is computed from current canonical owner read contracts. Resolver version may be a code/config version identifier; it is not a new mutable Home ledger.

If implementation requires a Home table merely to cache or select the primary card, stop and justify a separate persistence contract. Technical cache infrastructure, if introduced later, must remain disposable and authorization-safe.

## Access and trust boundary

Every read requires:

`valid full Parent session -> canonical Parent -> active Guardian relationship -> requested Student -> Home composition`

Rules:

- never trust a cached/browser Student selection as authorization;
- fail before candidate reads when Student access is denied;
- sibling switching performs a fresh server authorization and fresh composition;
- deep-linked action execution re-authorizes in the owning feature; Home visibility grants no command permission;
- Home returns member-visible projections only; staff Evidence notes, workforce data, audit details, internal policy diagnostics, and sibling data are excluded.

## Lifecycle and time

Resolver input includes a Core-generated evaluation instant `now`.

All comparisons use canonical timestamps from owning domains. UI-formatted dates are never parsed back into business time.

Approved full-model windows:

- physical touchpoint promotion: `4 hours` before canonical start;
- fresh learner-visible outcome: `24 hours` after canonical learner-visible publication/curation.

The F0 resolver applies the 4-hour rule. It preserves the 24-hour policy in contract/versioning but does not evaluate it until Priority 2 is introduced.

Home itself stores no lifecycle state. Pause/end/re-entry semantics come from the commercial owner; Journey/history access comes from their owners.

## Mutation safety, idempotency, and concurrency

Home resolution is read-only and creates no business mutation, command receipt, idempotency row, or “last seen” business fact.

A single result must be coherent for one Student/evaluation context. If source reads cannot be composed without cross-Student or materially incompatible version mixing, return degraded rather than guessing.

Executing a returned action is outside this resolver and uses the owning command's idempotency/concurrency rules.

## Audit and provenance

Ordinary Home reads create no business audit event.

Structured diagnostics should record request id, resolver version, selected priority class/reason code, and bounded canonical target identifiers when safe. They must not log Parent session tokens, PINs, private Evidence notes, or sensitive learner payloads.

Future policy edits, if materialized through Policy Center, use that owner's audit/provenance contracts.

## Policy and configuration implications

The following are approved presentation policy from the parent spec:

- canonical priority order 0 through 5;
- 4-hour physical promotion window;
- 24-hour fresh-outcome window;
- at most one primary action;
- pending commitment never masquerades as confirmed.

Founder-approved F0 resolver scope is `0 -> 1 -> 3 -> 4 -> 5`, with Priority 2 reserved but inactive. This is a versioned scope choice, not a renumbering or policy inversion.

This handoff does not introduce a new Policy Center implementation. Until separately governed, these values may be versioned resolver constants tied to `resolverVersion`.

Cache TTLs, bindings, logging, and deployment environment are deployment config, not Home business policy.

## Team Surface Decision

```yaml
surface: DUAL
primary_device: MOBILE

tos:
  app_family: NONE
  entry_context: No staff Home UI in F0.
  footer_items: []
  theme: NONE
  primary_action: NONE
  capture_requirements: NONE

bo:
  sidebar_group: NONE
  subnavigation: NONE
  primary_layout: NONE

shared:
  permission_context: Parent member read uses Parent session + Guardian authorization. Owning actions authorize independently.
  cross_domain_links: NONE

founder_layout_review: APPROVED
```

This F0 handoff creates no TOS/BO navigation or staff administration surface.

## Errors and observability

Stable outcomes:

- `401` invalid/expired/revoked Parent session;
- `403` Parent not currently authorized for requested Student;
- `400` malformed/non-canonical Student id;
- `200 READY` deterministic primary action resolved;
- `200 NEUTRAL` all required sources complete and no primary candidate applies;
- `200 DEGRADED` member context valid but safe priority selection is impossible because a potentially higher-priority required source is unavailable;
- `500` invariant/data-integrity failure with private diagnostics only.

Every response includes request/correlation id and `Cache-Control: no-store` unless a later security-reviewed cache contract explicitly replaces that rule.

## Required tests

At minimum:

1. same facts + same `now` + same resolver version produce identical output;
2. at most one primary action exists;
3. unauthorized sibling/Student fails before source reads;
4. sibling switching never reuses another learner's candidates;
5. confirmed physical touchpoint inside 4h outranks Journey/Explore/retained-value candidates;
6. touchpoint outside 4h remains secondary and does not outrank a valid higher eligible class;
7. `PENDING` touchpoint never resolves as confirmed primary;
8. F0 does not query raw Evidence/Collection/outcome sources and always returns `recentOutcome: null`;
9. the intentionally deferred Priority 2 source is absent, not `UNAVAILABLE`, so valid Path continuation may still resolve;
10. Path continuation remains Path-native and Home does not fabricate generic mastery;
11. Explore candidate cannot invent passes/capacity/eligibility;
12. one unavailable **registered** source capable of outranking the proposed candidate forces `DEGRADED`, not lower-priority fallback;
13. `COMPLETE + []` is distinguishable from `UNAVAILABLE`;
14. all registered sources complete + no candidates returns `NEUTRAL`;
15. tie-breaks are deterministic and never browser/order/random based;
16. Home read creates no business mutation/audit row;
17. member DTO/logging exposes no staff-only Evidence/Assessment or auth token;
18. private control plane still fails closed for unrelated Core routes;
19. full feature-contract/module-boundary verification passes.

Priority 2 freshness/publication tests are deferred to the later learner-visible outcome adapter slice.

## Validation commands

At implementation time use current canonical repository scripts, at minimum:

```bash
npm run typecheck
npm test
npm run verify
node scripts/verify-feature-contracts.mjs
node scripts/verify-module-boundaries.mjs
```

No remote D1 command is part of this handoff.

## Rollout and rollback safety

Future source rollout order after prerequisites:

1. implement typed candidate contracts and resolver tests in Core;
2. add one private member Home route;
3. prove Parent/Student isolation locally;
4. add the Piner BFF allowlisted Home route and consumer tests;
5. perform separately approved non-production integration proof;
6. require a distinct production merge/deploy gate.

This read slice writes no business data, so pre-production rollback is source revert.

## Implementation stop conditions

Stop rather than invent behavior when:

- required source-domain contracts are not locally integrated;
- Journey/Home would need legacy Notion/prototype data as authority;
- Home must query another module's D1 adapter/tables directly;
- safe priority cannot be resolved because source completeness is unknown;
- a proposed UI requires multiple equal primary actions;
- browser logic would need to choose priority from raw candidates;
- a policy value conflicts with the approved 4h/24h/priority contract;
- an action target cannot be re-authorized by its owning feature;
- a new global learner level/generic mastery is needed to populate Home;
- public Core ingress, remote migration, production binding, deploy, or production data mutation would be required without a separate Founder gate.

## Definition of Done

For the Founder-approved reduced scope, F0 Home is implementation-complete only when:

- one typed deterministic Core Home resolver exists;
- one private member Student Home endpoint exists;
- Parent -> Student authorization is server-enforced per read;
- source completeness is explicit;
- active F0 priority order `0 -> 1 -> 3 -> 4 -> 5` and the 4h physical rule are tested;
- Priority 2 remains explicitly reserved/inactive and `recentOutcome` remains null without querying raw Evidence;
- at most one primary action is returned;
- unknown higher-priority truth causes degraded/neutral behavior rather than fabricated fallback;
- no Home-owned business persistence exists;
- no Notion/prototype/frontend business inference exists;
- full Core verification passes;
- pino-web integration remains separately gated;
- no production release is implied by source completion.

## Independent audit

Promotion audit completed on 2026-08-29 for the reduced F0 scope. The implementation/audit must continue to verify:

- current-main member auth and Guardian authorization;
- recurring-learning commercial read contract;
- current Journey member projection;
- delivery/Open Studio commitment semantics;
- learner-visible outcome publication ownership remains intentionally deferred and is not queried by F0;
- candidate source-completeness semantics;
- deterministic tie-breaks and resolver policy version;
- module boundaries and no cross-module SQL;
- sibling-isolation, degraded mode, redaction, and no-store behavior;
- active migration stream status.

The registry is promoted with this handoff to `READY_FOR_IMPLEMENTATION`. Priority 2 remains outside implementation authority until a later explicit handoff adds its owner adapter.
