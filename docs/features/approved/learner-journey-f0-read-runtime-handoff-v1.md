---
title: Learner Journey F0 Member Read Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: learner-journey
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: F0 read-only implementation handoff subordinate to Learner Journey, ADR 0029, and the learner-delivery greenfield readiness plan
parent_spec: docs/features/approved/learner-journey.md
---

# Learner Journey F0 Member Read Runtime Handoff v1

## Purpose

Define the smallest canonical Journey read contract required by Piner Slice F0 without creating a parallel learner-progress store or competing with the active learner-delivery migration stream.

The prerequisite audit is complete for the first Path adapter. This handoff now authorizes the bounded **PianoHouse F0 member-read implementation** under the Founder-approved `PATH_BY_PATH_WITH_EXPLICIT_SUPPORT` rollout rule. Other Path adapters remain unsupported until their own definition/progress contracts are exact.

The F0 goal is:

`authenticated Parent -> authorized Student -> Path-native Journey projection -> Piner presentation`

The projection must be sufficient for Piner to show the learner's current Journey focus and recognized progress without frontend inference.

## Scope

Implementation agent may implement only this read slice:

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

The current-main prerequisite audit is satisfied for the PianoHouse-first F0 read:

1. `member-authentication` provides full Parent session validation plus Guardian-based Student re-authorization;
2. `tos-access-control` remains locally integrated for future privileged Journey mutations, although this slice is read-only;
3. ADR-0029 learner-delivery commercial, Path, Session, Participation/Attendance and Piano content/progression foundations are locally integrated;
4. `recurring-learning-commercial-spine` is reconciled to `IMPLEMENTED / LOCAL_INTEGRATED`;
5. PianoHouse definition/progress authority is exact on current main: Catalog owns immutable/versioned Piano progression profiles and repertoire items, while Learning Progress owns Student repertoire progress and recognized milestone achievements;
6. typed owner-module application ports are available, so `learner-journey` does not query another module's tables or import another module's persistence adapter.

Founder approved `PATH_BY_PATH_WITH_EXPLICIT_SUPPORT` on 2026-08-29. PianoHouse is the first supported adapter. ArtChitect, Little Piner Art and Little Piner Piano remain explicit unsupported current-Path states until their own adapters are approved and implemented.

## Module and ownership boundary

`learner-journey` owns the member Journey projection contract and Path-adapter composition. It does **not** create a second Piano progress ledger.

For the first adapter:

- Identity owns Parent, Guardian relationship and Student identity;
- Membership owns current commercial Path context and exposes current active Path ids through a typed application port;
- Catalog owns Path identity, Piano repertoire items and immutable/versioned Piano progression profiles;
- Learning Progress owns `student_repertoire_progress` and `piano_milestone_achievements`;
- Journey adapts those owner facts into the member-safe `REPERTOIRE_PIECE` projection.

Journey must not import another module's D1 adapter or issue convenience SQL against another module's tables. The source-native Piano progress id is the PianoHouse F0 `journeyId`; the Piano progression profile id/version is its definition provenance.

Piner owns presentation only. It may select an active Student locally for navigation, but every protected Journey request re-authorizes that Student in Core. The private `ParentMemberControlPlane` exposes the Journey read and must not broaden into the default Core HTTP router for this Piner service-binding use case.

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

The F0 DTO is read-oriented and presentation-safe. It includes explicit current-Path support state so unsupported adapters cannot masquerade as an empty supported Journey:

```ts
type MemberJourneyState = "READY" | "NO_ACTIVE_JOURNEY" | "NO_SUPPORTED_PATH";
type JourneySupportState = "SUPPORTED" | "UNSUPPORTED";
type JourneyUnsupportedReason = "ADAPTER_NOT_IMPLEMENTED";

interface MemberJourneyProjection {
  state: MemberJourneyState;
  student: { id: StudentProfileId; displayName: string };
  paths: MemberJourneyPathProjection[];
  journeys: MemberJourneySummary[];
  asOf: string;
}

interface MemberJourneyPathProjection {
  path: { id: PathProgramId; key: string; displayName: string };
  support: JourneySupportState;
  unsupportedReason: JourneyUnsupportedReason | null;
  journeys: MemberJourneySummary[];
}

interface PianoHouseJourneySummary {
  journeyId: StudentRepertoireProgressId;
  path: { id: PathProgramId; key: string; displayName: string };
  definition: { owner: "PIANO_PROGRESSION_PROFILE"; id: PianoProgressionProfileId; version: number };
  track: null;
  grammar: "REPERTOIRE_PIECE";
  focus: { id: PianoRepertoireItemId; label: string; note: null };
  progress: RepertoirePieceProgressProjection;
  lastRecognizedAt: string | null;
}
```

For PianoHouse, only `ACTIVE` per-piece `StudentRepertoireProgress` is a current Journey. `COMPLETED` and `STOPPED` progress remain vested source history but do not appear as current Journey summaries. No global Piano Student level or cross-Path percentage exists.

Member projection also respects Catalog member visibility: only `PUBLISHED` Piano repertoire items may appear in the current Journey DTO. Active progress tied to a non-member-visible catalog item is not exposed as learner-facing Journey state.

Current Path relevance comes from active Subscription truth through Membership's typed current-Path read. An active current Path whose adapter is not implemented appears as `UNSUPPORTED / ADAPTER_NOT_IMPLEMENTED`.

### Empty and unsupported states

For an authorized Student with no current active Journey on a supported current Path, return `NO_ACTIVE_JOURNEY`. For a Student whose current Paths are all unsupported by the current rollout, return `NO_SUPPORTED_PATH`; do not collapse this into empty Journey. If the Student has no current commercial Paths, `NO_ACTIVE_JOURNEY` with empty `paths` and `journeys` is canonical.

Piner must not fill any of these states from fixtures, historical prototype state, Attendance, Notion, sibling data or another Path grammar.

### Multiple Paths

A Student may have multiple current Paths. `paths[]` reports each current Path independently and `journeys[]` flattens only supported current Journey summaries. Ordering is deterministic from canonical Path code/id and Piano repertoire sort/start/id metadata, never browser insertion order.

## Persistence and migration

**No new Journey persistence or migration is required or authorized for the PianoHouse F0 adapter.**

The adapter uses source-native canonical owner persistence already locally integrated:

- definition provenance: `piano_progression_profiles.id/version`;
- repertoire focus: `piano_repertoire_items`;
- learner Journey identity/current state: `student_repertoire_progress.id/status`;
- recognized progress/provenance: active `piano_milestone_achievements`.

The application-level Journey envelope is a read projection, not a persisted competing source of truth. Future Path adapters may require their own approved owner persistence; such work is outside this PianoHouse-first handoff and must not be inferred from this DTO.

If a future adapter would require copying legacy tables, querying Notion as authority, inventing curriculum values, or duplicating owner progress truth, stop and produce that Path's owner handoff first.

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
- `200 + NO_ACTIVE_JOURNEY` — authorized Student has no active/current Journey on a supported current Path (or no current commercial Path);
- `200 + NO_SUPPORTED_PATH` — the Student has current commercial Path state, but all current Path adapters are explicitly unsupported in this rollout;
- `503` — required canonical Journey/definition/owning-module dependency is unavailable;
- `500` with private diagnostics — invariant violation such as incompatible persisted definition/progress provenance. Do not downgrade integrity failures into fabricated empty state.

The exact new `ErrorCode` names, if any, must follow the repository `DomainError` framework during implementation. Reuse existing authentication/Student-access errors where their semantics already match.

Every response carries a request/correlation id and `Cache-Control: no-store`. Operational logs must include canonical request context and bounded identifiers but redact Parent session tokens and learner-private assessment material.

## Required tests

At minimum:

1. valid Parent + authorized Student + active PianoHouse per-piece progress returns `READY`;
2. PianoHouse definition provenance is the canonical progression profile id/version and `journeyId` is the source `student_repertoire_progress.id`;
3. supported PianoHouse with no active progress returns `NO_ACTIVE_JOURNEY`;
4. unsupported-only current Path returns `NO_SUPPORTED_PATH` plus explicit `UNSUPPORTED / ADAPTER_NOT_IMPLEMENTED`;
5. mixed supported/unsupported Paths remain separate and deterministically ordered;
6. completed/stopped Piano progress, progress without a current active Subscription, and non-`PUBLISHED` repertoire items are not current member Journeys;
7. Parent A cannot read Parent B's Student, and sibling switching re-authorizes each Student independently;
8. invalid/expired/revoked session fails before Journey lookup and malformed Student id fails closed;
9. PianoHouse remains per-piece with no global learner Piano level or fabricated percentage;
10. member DTO omits staff-only assessment notes, assessor ids, PINs and session tokens;
11. private member control-plane dispatch stays allowlisted and responses remain `no-store` with request id propagation;
12. full repository typecheck, feature governance, module-boundary and test verification stays green.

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

This handoff is read-only. The PianoHouse implementation PR must be source-validated locally before any integration deployment.

Rollout order:

1. implement Core application read service and tests;
2. extend the private member control plane with the single Journey route;
3. validate local integration with Parent/Guardian/Student and canonical Journey fixtures created through owning modules;
4. add the Piner BFF allowlisted route and sibling-isolation tests;
5. only then consider a separately approved non-production service binding/deployment proof;
6. production merge/deploy remains a separate Founder gate.

Rollback before production is source revert. No data rollback exists because this slice must not write data.

## Implementation stop conditions

Stop and report instead of expanding this implementation if any of these become true:

- the ADR-0029 learner-delivery target schema/contracts consumed by the PianoHouse adapter are no longer locally integrated;
- PianoHouse definition/progress ownership is no longer exact or would require duplicate Journey persistence;
- implementation would need to copy/query legacy Journey/learner tables or Notion as authority;
- Path progression values required by the code are not Founder/curriculum-approved;
- the member read would bypass current Parent -> Student authorization;
- another module's D1 adapter must be imported or its tables queried directly for convenience;
- a global cross-Path learner level is required to satisfy the proposed UI;
- frontend inference is required because the Core projection is insufficient;
- public Core ingress would be needed;
- any remote migration, production binding, deploy, or production data mutation is required without a separate Founder gate.

## Definition of Done

This PianoHouse-first F0 slice becomes implementation-complete when:

- one typed canonical Journey read service exists in Core;
- one private member Student Journey endpoint exists;
- Parent -> Student authorization is server-enforced per request;
- Path-native Journey grammar is preserved;
- `READY`, `NO_ACTIVE_JOURNEY`, and `NO_SUPPORTED_PATH` are deterministic canonical outcomes;
- no fixture/Notion/prototype fallback exists;
- no global learner level is fabricated;
- no new Journey write/persistence scope slipped into the read slice without its own authority;
- required tests and full Core verification pass;
- Piner consumer integration remains separately gated;
- no production release has occurred merely because source implementation is complete.

## Independent audit

The promotion audit was completed against current main before implementation. It established:

- commercial/learner-delivery owner foundations are locally integrated;
- Parent session + Guardian authorization is canonical;
- PianoHouse progression profiles, repertoire progress and milestone achievements are existing source-native owner truth;
- no new Journey persistence is needed for the first adapter;
- Founder approved `PATH_BY_PATH_WITH_EXPLICIT_SUPPORT`;
- the implementation can remain behind typed owner-module ports with no convenience cross-domain SQL.

Implementation completion still requires fresh full repository verification and an independent source/tests review with no unresolved P0/P1 findings. Production deploy, remote D1 mutation and Piner consumer release remain separate Founder gates.
