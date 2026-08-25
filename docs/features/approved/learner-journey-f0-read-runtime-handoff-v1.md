---
title: Learner Journey F0 Member Read Runtime Handoff v1
document_type: CODEX_HANDOFF
feature_id: learner-journey
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: BLOCKED_BY_PREREQUISITES
canonical_repo: pino-core
authority: F0 read-only implementation handoff subordinate to Learner Journey, ADR 0029, and the learner-delivery greenfield readiness plan
parent_spec: docs/features/approved/learner-journey.md
---

# Learner Journey F0 Member Read Runtime Handoff v1

## Purpose

Define the smallest canonical Journey read contract required by Piner Slice F0 without creating a parallel learner-progress store or competing with the active learner-delivery migration stream.

This handoff is technically bounded but **blocked by prerequisites**. It does not authorize runtime implementation until the canonical learner-delivery foundations named below are locally integrated and the Journey persistence owner contract is resolved from current main.

The F0 goal is:

`authenticated Parent -> authorized Student -> Path-native Journey projection -> Piner presentation`

The projection must be sufficient for Piner to show the learner's current Journey focus and recognized progress without frontend inference.

## Scope

Once prerequisites are satisfied, Codex may implement only this read slice:

1. a typed Core application read service for one authorized Student's current Journey projection;
2. a Parent/member transport route on the private `ParentMemberControlPlane`;
3. server-side Parent -> Student re-authorization on every Journey read;
4. Path-native projection adapters over canonical Journey facts/definitions owned by Core;
5. stable empty/degraded outcomes;
6. request-id propagation and `Cache-Control: no-store`;
7. unit/integration/security tests for sibling isolation and no fallback to legacy/prototype data.

Preferred private transport shape:

`GET /v1/member/students/:studentProfileId/journey`

The corresponding Piner BFF route may later be:

`GET /api/piner/students/:studentProfileId/journey`

The browser route is a consumer concern and remains separately gated in `pino-web`.

## Non-goals

This handoff does not authorize:

- new Journey schema or migrations before the owning greenfield persistence contract lands;
- Journey progress, Assessment, Achievement, EVI, correction, or definition-write commands;
- a global learner level shared across Paths;
- deriving mastery directly from Attendance;
- Home next-action selection;
- Collection, Practice, Campaign, rewards, companion/world persistence, or Open Studio eligibility;
- importing legacy Piner prototype state as canonical truth;
- querying legacy Notion data as learner truth;
- public Core ingress;
- production D1 mutation, migration, deployment, binding, or Piner release.

## Dependencies and prerequisites

Implementation remains blocked until all of the following are true on the implementation branch's current-main lineage:

1. `member-authentication` Parent session + Guardian-based Student authorization remains at least `DOMAIN_CONTRACT_AVAILABLE` and the private member control-plane boundary remains intact;
2. `tos-access-control` is locally integrated for later privileged Journey mutations, even though this F0 slice is Parent-read-only;
3. the ADR-0029 learner-delivery greenfield runtime foundations needed to resolve Student, Path, Syllabus/definition context, Session/Participation/Attendance provenance, and recurring-learning identity are locally integrated from their owning slices;
4. the Journey owning persistence/definition contract has been approved against the post-greenfield schema rather than inferred from legacy tables;
5. current-main module boundaries expose typed owning-module contracts instead of requiring Journey to query another module's D1 adapter directly.

The active Notion/greenfield migration stream may advance independently. This handoff must be rebased and re-audited against the exact resulting schema before implementation begins.

## Module and ownership boundary

`learner-journey` owns Journey definitions, durable Journey/progress facts, Path-native interpretation, and the member Journey projection.

Identity owns Parent, Guardian relationship, and Student identity. Catalog/delivery/participation own their respective canonical facts. Journey may consume those facts through typed application contracts; it must not import another module's D1 adapter or issue convenience SQL against another module's tables.

Piner owns presentation only. It may select an active Student locally for navigation, but every protected Journey request must re-authorize that Student in Core.

The private `ParentMemberControlPlane` may expose the Journey read route. It must not broaden into the default Core HTTP router or grant Piner access to unrelated Core surfaces.

## Canonical model and contracts

### Member Journey read request

Input:

```ts
interface MemberJourneyReadRequest {
  studentProfileId: StudentProfileId;
}
```

Caller-supplied Parent ids, Journey ids, Path ids, levels, definition versions, or authorization claims are not accepted as authority.

### F0 member Journey projection

The F0 DTO is intentionally read-oriented and presentation-safe:

```ts
type MemberJourneyState = "READY" | "NO_ACTIVE_JOURNEY";

type JourneyGrammar =
  | "ATTENDANCE_CHECKPOINT"
  | "SKILL_TOPOLOGY"
  | "REPERTOIRE_PIECE"
  | "PATH_NATIVE";

interface MemberJourneyProjection {
  state: MemberJourneyState;
  student: {
    id: StudentProfileId;
    displayName: string;
  };
  journeys: MemberJourneySummary[];
  asOf: string; // server-generated canonical instant
}

interface MemberJourneySummary {
  journeyId: JourneyId;
  path: {
    id: PathProgramId;
    key: string;
    displayName: string;
  };
  definition: {
    id: JourneyDefinitionId;
    version: number;
  };
  track: null | {
    id: string;
    displayName: string;
  };
  grammar: JourneyGrammar;
  focus: {
    id: string;
    label: string;
    note: string | null;
  };
  progress: JourneyProgressProjection;
  lastRecognizedAt: string | null;
}
```

`JourneyProgressProjection` must be a discriminated union owned by Journey. It may expose only facts meaningful for the Path grammar. Examples:

- `ATTENDANCE_CHECKPOINT`: current checkpoint and an attended-session counter only where the versioned Path definition actually uses that counter;
- `SKILL_TOPOLOGY`: active/recognized topology nodes, not a fabricated percentage unless the definition explicitly owns such a metric;
- `REPERTOIRE_PIECE`: current repertoire item plus the recognized per-piece level/checkpoint; never a global Piano Student level;
- `PATH_NATIVE`: a versioned Path adapter projection when none of the first three grammars is semantically correct.

The implementation must define the exact TypeScript union from the approved post-greenfield Journey definition model. It must not invent unsettled curriculum values. In particular, Little Piner Piano's exact level count remains unset until its owning definition is approved.

### Empty state

For an authenticated Parent who is authorized for the Student but has no active/current Journey fact:

```json
{
  "data": {
    "state": "NO_ACTIVE_JOURNEY",
    "student": { "id": "<canonical-id>", "displayName": "..." },
    "journeys": [],
    "asOf": "<server-instant>"
  }
}
```

This is a successful canonical empty state. Piner must not fill it from fixtures, historical prototype state, Attendance, Notion, or sibling data.

### Multiple Paths

A Student may have multiple current Journeys. The response therefore returns `journeys[]`; the server does not collapse them into one cross-program level. Ordering must be deterministic from canonical Path/Journey metadata defined during implementation readiness, not browser insertion order.

## Persistence and migration

**No persistence or migration is authorized by this F0 read handoff.**

The projection must read canonical Journey persistence created by the eventual Journey owner implementation after the ADR-0029 learner-delivery greenfield schema is locally integrated.

Before code starts, the implementation PR must identify:

- exact Journey definition/progress tables or owning repository interfaces;
- stable canonical ids and definition-version provenance;
- indexes required for bounded Student reads;
- how current Journey state is distinguished from vested history;
- how Session/Participation/Attendance source provenance is consumed without re-owning those tables.

If satisfying the DTO would require creating Journey tables, copying a legacy migration, or querying disposable/pre-greenfield learner tables, stop and produce the owning persistence handoff first.

## Access and trust boundary

Parent/member Journey reads require:

`valid full Parent session -> canonical Parent principal -> active Guardian relationship -> requested canonical Student -> Journey read`

Rules:

- resolve the Parent from the validated session token only;
- re-run `requireParentCanAccessStudent` or its current canonical successor for every Student-scoped read;
- never trust browser-selected Student ids as proof of ownership;
- never infer authorization from a prior `/students` response or client cache;
- return no Journey data before authorization succeeds;
- an unauthorized sibling/Student id is a server-side denial, not an empty Journey;
- Piner's private service binding is transport authority only and grants no cross-Student access by itself.

Staff permissions are not used by this Parent read endpoint. Future TOS/BO Journey commands remain governed by the permission set in the parent spec.

## Lifecycle and time

`asOf` is generated by Core from the server clock for the read.

Projection semantics preserve the four Journey clocks rather than collapsing them:

- Enrollment Cycle;
- Learning Block;
- Attended-Session Counter where the Path definition uses it;
- PINO Term/Kỳ.

Only clock values actually owned and meaningful to the Path may appear in `JourneyProgressProjection`.

The projection binds historical/recognized progress to the definition version that interpreted it. A later definition publication must not silently reinterpret previously recognized progress.

Commercial Pause/end/re-entry may affect current visibility/access through owning contracts but must not erase vested Journey history.

## Mutation safety, idempotency, and concurrency

This slice is read-only and creates no business mutation.

Reads must nevertheless be snapshot-consistent enough that one response cannot mix Student A identity with Student B Journey state or mix incompatible definition/progress versions. If current D1/application contracts cannot provide a coherent bounded read, stop rather than compensate in the frontend.

No command receipt, idempotency key, or audit mutation is created for ordinary reads.

## Audit and provenance

Ordinary member Journey reads do not create business audit events.

Returned recognized progress must retain enough internal provenance to be interpretable against its Journey definition/version and canonical source facts, even when the member DTO intentionally omits staff-only Evidence/Assessment detail.

Authentication/authorization denials and dependency failures remain observable through structured logs/request ids without logging PINs, session tokens, private assessment notes, or raw sensitive payloads.

## Policy and configuration implications

No new Policy Center stream is authorized.

Path topology, checkpoints, repertoire progression grammar, worksheet/skill mappings, and Journey presentation metadata remain versioned curriculum definitions owned by Journey/Catalog as specified by the parent contract. They do not become generic business Policy merely because they are editable.

## Team Surface Decision

```yaml
surface: DUAL
primary_device: MOBILE

tos:
  app_family: NONE
  entry_context: Future Journey operational reads/mutations remain in their owning approved TOS learning context; this F0 slice adds no staff UI.
  footer_items: []
  theme: NONE
  primary_action: NONE
  capture_requirements: NONE

bo:
  sidebar_group: NONE
  subnavigation: NONE
  primary_layout: NONE

shared:
  permission_context: Parent member read uses Parent session + Guardian relationship; future staff Journey actions use canonical Journey permissions.
  cross_domain_links: NONE

founder_layout_review: APPROVED
```

This F0 handoff implements no TOS/BO UI or navigation change. `DUAL` reflects the parent feature's future surfaces only; no new staff entry point is authorized here.

## Errors and observability

Stable member-facing outcomes:

- `401` — invalid/expired/revoked Parent session;
- `403` — Parent is not currently authorized for the requested Student;
- `400` — malformed/non-canonical Student id;
- `200 + NO_ACTIVE_JOURNEY` — authorized Student has no active/current Journey projection;
- `503` — required canonical Journey/definition/owning-module dependency is unavailable;
- `500` with private diagnostics — invariant violation such as incompatible persisted definition/progress provenance. Do not downgrade integrity failures into fabricated empty state.

The exact new `ErrorCode` names, if any, must follow the repository `DomainError` framework during implementation. Reuse existing authentication/Student-access errors where their semantics already match.

Every response carries a request/correlation id and `Cache-Control: no-store`. Operational logs must include canonical request context and bounded identifiers but redact Parent session tokens and learner-private assessment material.

## Required tests

At minimum:

1. valid Parent + authorized Student + one canonical Journey returns `READY`;
2. authorized Student with no active Journey returns `NO_ACTIVE_JOURNEY` and `journeys: []`;
3. Parent A cannot read Parent B's Student even if the Student id is known;
4. sibling switching re-authorizes each Student independently and never leaks the prior sibling projection;
5. invalid/expired/revoked session fails before Journey lookup;
6. malformed Student id fails closed;
7. multiple Path Journeys stay separate and deterministically ordered;
8. PianoHouse repertoire progress remains per-piece and cannot produce a global learner Piano level;
9. Attendance alone cannot manufacture recognized mastery for grammars that require another recognition rule;
10. definition-version provenance is preserved in the DTO;
11. dependency failure returns stable degraded error and never fixture/Notion/prototype data;
12. private member control-plane route cannot reach unrelated Core routes;
13. response/cache/logging tests prove no session token, PIN, raw Evidence, or staff-only Assessment note leakage;
14. full repository module-boundary and feature-contract verification remains green.

## Validation commands

Use the exact repository commands current at implementation time. At minimum:

```bash
npm run typecheck
npm test
npm run verify
node scripts/verify-feature-contracts.mjs
node scripts/verify-module-boundaries.mjs
```

If repository scripts differ on the implementation branch, use the canonical package scripts rather than inventing bypass commands.

No remote D1 command is part of this handoff's validation.

## Rollout and rollback safety

This handoff is read-only and blocked before implementation. A future implementation PR must be source-validated locally before any integration deployment.

Rollout order after prerequisites become satisfied:

1. implement Core application read service and tests;
2. extend the private member control plane with the single Journey route;
3. validate local integration with Parent/Guardian/Student and canonical Journey fixtures created through owning modules;
4. add the Piner BFF allowlisted route and sibling-isolation tests;
5. only then consider a separately approved non-production service binding/deployment proof;
6. production merge/deploy remains a separate Founder gate.

Rollback before production is source revert. No data rollback exists because this slice must not write data.

## Codex stop conditions

Stop and report instead of implementing if any of these remain true:

- the ADR-0029 learner-delivery target schema/contracts needed by Journey are still being rewritten or are not locally integrated;
- Journey persistence ownership is unresolved;
- implementation would need to copy/query legacy Journey/learner tables or Notion as authority;
- Path progression values required by the code are not Founder/curriculum-approved;
- the member read would bypass current Parent -> Student authorization;
- another module's D1 adapter must be imported or its tables queried directly for convenience;
- a global cross-Path learner level is required to satisfy the proposed UI;
- frontend inference is required because the Core projection is insufficient;
- public Core ingress would be needed;
- any remote migration, production binding, deploy, or production data mutation is required without a separate Founder gate.

## Definition of Done

This handoff becomes implementation-complete only when, after prerequisites are explicitly satisfied:

- one typed canonical Journey read service exists in Core;
- one private member Student Journey endpoint exists;
- Parent -> Student authorization is server-enforced per request;
- Path-native Journey grammar is preserved;
- `READY` and `NO_ACTIVE_JOURNEY` are deterministic canonical outcomes;
- no fixture/Notion/prototype fallback exists;
- no global learner level is fabricated;
- no new Journey write/persistence scope slipped into the read slice without its own authority;
- required tests and full Core verification pass;
- Piner consumer integration remains separately gated;
- no production release has occurred merely because source implementation is complete.

## Independent audit

Before promoting this handoff from `BLOCKED_BY_PREREQUISITES` to `READY_FOR_CODEX`, perform a fresh audit of:

- current Core main and the final learner-delivery post-greenfield schema;
- Journey persistence/definition ownership;
- Parent session and Guardian authorization implementation;
- module-boundary compliance;
- Path-native DTO semantics against current curriculum definitions;
- error/redaction/no-store behavior;
- F0 sibling-isolation and no-fallback acceptance criteria;
- active migration stream status.

Promotion requires a registry change on current main. This document alone never authorizes implementation while the handoff remains blocked.
