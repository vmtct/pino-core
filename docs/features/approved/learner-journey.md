---
title: Learner Journey
feature_id: learner-journey
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved learner progression, Journey-definition, and assessment boundary
surfaces: piner, pino-core, pino-team-os
related_adrs: docs/adr/0021-learner-state-and-collection-boundary.md, docs/adr/0029-learner-delivery-greenfield-ontology.md
code_modules:
---

# Learner Journey

> Greenfield rebaseline: Journey remains approved and distinct from commercial entitlement. Its future Session/Attendance/Subscription integrations must use the ADR 0029 commercial, occurrence, and participation contracts rather than superseded current learner/delivery schemas.

## Intent

Define canonical learner progression/history across PINO Paths without collapsing all learning into one generic LMS level model.

The governing doctrine is:

> One canonical learner state, many projections.

Piner Journey, TOS Daily Operations, physical progress boards, Collection context, and future Pinoria project shared canonical facts rather than keeping parallel progress stores.

## Boundary

Learner Journey owns durable curriculum position/topology and recognized learner progress for one canonical Student within a Path/track.

It does not own Parent authentication, Membership lifecycle, Session scheduling/Booking, raw Media storage, Collection curation, Practice-player UX, billing, or product copy.

Journey consumes canonical Syllabus/Session/Attendance/Evidence/Assessment facts and produces durable Journey Progress/Achievement state according to versioned Path definitions.

## Canonical concept separation

The following concepts remain distinct:

- `Syllabus` — intended lesson/content context;
- `Session` — dated physical occurrence;
- `StudentSessionContext` equivalent — learner-specific active curriculum context inside a Session;
- `Attendance` — participation truth;
- `Evidence` — observable proof;
- `Assessment` — professional interpretation;
- `Achievement` — recognized milestone/progress result;
- `Artifact` — durable learner-owned creation/collectible/outcome;
- `Journey Progress` — durable curriculum position/topology.

Attendance may trigger an approved Path-specific rule, but Attendance is not universal mastery.

## Four clocks

The architecture preserves four distinct clocks:

1. **Enrollment Cycle** — learner-relative commercial/access window.
2. **Learning Block** — curriculum/content rhythm.
3. **Attended-Session Counter** — learner-relative count of qualifying attended Sessions where the Path uses attendance-led checkpoints.
4. **Term / Kỳ** — PINO-wide reporting/showcase period.

These clocks must not be collapsed into one generic `cycle` field.

Commercial renewal does not reset Journey history automatically.

## Rolling enrollment

Rolling enrollment is canonical across all Paths.

Two Students in the same RunningClass/Session may therefore have different learner-relative Journey contexts.

The system must be able to resolve a Student-specific context conceptually equivalent to:

`Student + Session + Path + active Journey/track + definition version -> expected/optional Evidence + possible assessment/checkpoint/progress action`

TOS operations produce canonical facts once. Piner and physical boards consume projections from those facts.

## Path-native progression

The shared Journey architecture must support different progression grammars rather than force all Paths into one global level model.

Approved current directions include:

- **Little Piner Art** — participation/attendance-led progression with learner-relative checkpoints plus developmental assessment;
- **ArtChitect** — Foundation skill/worksheet progression plus Specialty topology;
- **PianoHouse** — repertoire-piece-specific Journey levels rather than one global Student piano level;
- **Little Piner Piano** — early-years/self-paced song progression distinct from PianoHouse per-piece levels.

Current settled numeric/content baselines may seed the first versioned definitions during technical readiness. Values explicitly still under curriculum design remain unset and must not be invented. In particular, Little Piner Piano exact level count remains open until the corresponding definition is confirmed.

## Piner F0 Path rollout decision — 2026-08-29

Founder approved **PATH_BY_PATH_WITH_EXPLICIT_SUPPORT**. Piner F0 does not wait for every live Path to have an adapter. A Path may become member-readable when its own definition/progress authority is exact.

For every Student-relevant current Path, Core must explicitly report whether Journey projection is `SUPPORTED` or `UNSUPPORTED`. Unsupported is canonical state, not an error and not `NO_ACTIVE_JOURNEY`. No consumer may substitute prototype fixtures, Notion, Attendance inference, sibling state, or another Path's progression grammar.

The first adapter may be PianoHouse because its repertoire/milestone owner runtime already exists. Other Paths remain explicitly unsupported until their own adapter contract is approved and implemented.

The PianoHouse F0 implementation uses the existing source-native owner facts rather than a duplicate Journey ledger: Piano progression profile id/version is definition provenance; `student_repertoire_progress.id` is the source-native per-piece Journey identity; recognized milestone achievements provide current recognized progress. The shared Journey envelope is a projection contract only.

## Versioned Journey definitions

Journey definitions are versioned curriculum definitions.

A definition may include:

- topology/nodes/tracks;
- level/checkpoint definitions;
- prerequisites;
- Learning Block definitions;
- worksheet definitions and worksheet-to-skill mappings;
- specialty branches;
- milestone/Achievement criteria;
- supported modalities;
- Path-specific progression grammar;
- EVI profile references;
- board/Piner presentation metadata.

Ordinary definition changes affect future interpretation and do not rewrite historical progress.

Historical Achievement, Assessment, and Journey Progress retain enough definition/version provenance to remain interpretable after later curriculum edits.

A curriculum definition is not automatically generic Policy Center business policy. The owning learning domain determines whether a value is a versioned definition, business Policy, operational decision, or presentation metadata.

## EVI developmental assessment

EVI remains inside the Learner Journey capability for v1 as a developmental-assessment framework family.

It is distinct from Journey progression:

- Journey answers what has been completed, recognized, or unlocked;
- EVI answers how underlying learner capabilities are developing;
- EVI is not mechanically derived from Journey level;
- Path-specific EVI profiles may use different pillar labels/interpretation while sharing one assessment architecture;
- a closed EVI snapshot is immutable and tied to the profile/version used at capture.

A separate future EVI featureId is deferred unless independent lifecycle/ownership complexity later justifies it.

## Access Control

### Parent/member read

Piner Journey reads require:

`valid member session -> canonical Parent -> currently authorized Student -> Journey read`

Client-supplied Student/Journey IDs do not prove ownership. Current Membership may affect future/unowned visibility, but Pause/end must not rewrite vested Journey history.

### TOS permissions

Approved permission keys:

- `learning.journey.view`
- `learning.progress.record`
- `learning.progress.correct`
- `learning.assessment.submit`
- `learning.achievement.award`
- `learning.definition.view`
- `learning.definition.manage`
- `learning.definition.publish`

Approved scope constraints:

| Permission | Valid scopes | Context rule |
|---|---|---|
| `learning.journey.view` | `GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS` | target Student/Journey must resolve inside canonical scope |
| `learning.progress.record` | `GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS` | Session-derived mutations must reference the canonical StudentSessionContext/Session that produced the progress |
| `learning.progress.correct` | `GLOBAL`, `CENTER`, `PATH` | explicit reason required; correction preserves provenance/history rather than silent rewrite |
| `learning.assessment.submit` | `GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS` | target Student/assessment context must match canonical Path/Session scope |
| `learning.achievement.award` | `GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS` | manual award must satisfy Journey definition/invariants; permission does not bypass criteria unless a separately authorized correction path exists |
| `learning.definition.view` | `GLOBAL`, `PATH` | definitions are Path curriculum, not RunningClass-local configuration |
| `learning.definition.manage` | `GLOBAL`, `PATH` | edits create/change draft/versioned definition state; they do not rewrite historical learner facts |
| `learning.definition.publish` | `GLOBAL`, `PATH` | publish is intentionally separate from edit/manage |

`RUNNING_CLASS` is allowed for ordinary Session-linked progress/assessment/award operations because the target has a canonical class/session context. It is not valid for definition management or historical correction.

Role/job-title names never authorize these actions. Backend enforcement uses canonical TOS User + Permission + Scope + Context.

## Lifecycle and time

Journey must preserve:

- active learner Journey/track state;
- definition/version effective time;
- learner-relative Attended-Session counters where configured;
- progress/Achievement occurrence time and record time;
- immutable closed EVI snapshot time;
- explicit migration provenance when a learner is moved between definition versions.

Definition changes while Sessions are in flight must not cause the same observed work to be interpreted against an arbitrary later definition. Technical readiness must define how a Session/Student context binds to the applicable version.

## Mutation safety

Technical implementation must preserve at least these invariants:

- duplicate Attendance/Evidence delivery cannot duplicate progress/Achievement;
- retries are idempotent by canonical command/source identity;
- concurrent staff mutations cannot award the same checkpoint twice;
- prerequisite checks and resulting progress/Achievement/audit commit consistently;
- corrections append/provenance-adjust rather than destructively erase historical meaning;
- definition publication cannot silently reinterpret already-recorded progress;
- cross-Student/cross-Path attachment is rejected server-side.

Exact D1 transaction and revision strategy belongs to technical readiness.

## Audit and provenance

Material auditable events include at least:

- Journey definition/version published;
- Journey progress/checkpoint/level recorded;
- Journey progress corrected;
- Achievement manually/system awarded where material;
- Assessment/EVI snapshot closed;
- explicit learner migration between definition versions.

Audit records actor/system source, target, source context, before/after material state where applicable, definition/version, effective/record time, reason for correction, and request/correlation context.

Routine reads/projections do not create business audit.

## Policy / configuration classification

### `INVARIANT`

- one canonical learner state, many projections;
- four clocks remain separate;
- renewal does not reset Journey automatically;
- Attendance/Evidence/Assessment/Achievement/Artifact/Journey Progress are distinct;
- historical state remains interpretable against its version;
- EVI is distinct from Journey level;
- frontend/prototype state is never canonical progress truth.

### Versioned curriculum definition

Examples include topology, levels, checkpoint criteria, worksheet/skill mapping, specialty branches, repertoire blocks, milestone criteria, EVI profiles, and Path presentation metadata.

### `POLICY`

Only values deliberately modeled as time-varying business rules belong to Policy Center. Curriculum content is not promoted into Policy Center merely because Founder can edit it.

### `OPERATIONAL_DECISION`

Staff observation/assessment and explicitly authorized corrections are operational decisions executed within definition/invariant constraints.

## Error / failure concepts

Technical readiness must provide stable outcomes for:

- member authentication/Student authorization failure;
- TOS permission/scope/context denial;
- missing active Journey or definition;
- invalid prerequisite/progress transition;
- duplicate/idempotent event;
- stale/concurrent mutation;
- definition version mismatch;
- assessment conflict;
- dependency unavailable;
- invalid cross-Student/cross-Path source attachment.

Operational diagnostics remain private and must not leak staff-only Evidence/assessment notes into Piner.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. Core owns canonical Journey definitions and learner Journey/progress state for the canonical Student; Piner, TOS, physical boards and future world projections consume shared facts rather than parallel stores.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. Parent/member reads require current Parent→Student authorization; staff mutations use canonical TOS Permission + Scope + Context with the approved learning permission set and scope constraints.

### F3. Lifecycle and Time

COMPLETE. The four clocks, definition/version effective time, occurrence versus record time, EVI snapshot time and explicit definition-version migration provenance remain distinct.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE in product contract. Duplicate source delivery, retries, concurrent awards, corrections, definition publication and cross-Student/cross-Path attachment require database-authoritative idempotency/concurrency protections in technical readiness.

### F5. Audit and Change Provenance

COMPLETE. Definition publication, progress recording/correction, Achievement awards, EVI closure and definition-version migration retain material actor/source/version/time/reason provenance.

### F6. Policy, Configuration, and Decision Ownership

COMPLETE. Invariants, versioned curriculum definitions, deliberate business Policy and staff operational decisions are separated; curriculum does not become Policy Center merely because Founder can edit it.

### F7. Errors, Observability, and Operational Failure

COMPLETE in product contract. Stable authorization, transition, duplicate/stale, version, assessment, dependency and cross-context failures are required while operational diagnostics remain private.

## Acceptance Criteria

- one canonical Journey feeds TOS/Piner/physical projections;
- four clocks remain separate;
- rolling enrollment works without resetting learner history at renewal;
- Path-native progression is supported;
- Attendance is not universal mastery;
- historical progress/Achievement/Assessment remains tied to definition version;
- EVI remains developmental assessment rather than a Journey-level alias;
- learner reads use member authorization;
- staff mutations use approved TOS permissions/scopes/context;
- retries/concurrency cannot duplicate progress;
- current prototype/legacy branch state is never imported as canonical truth without a governed migration.

## Non-goals

- final persistence schema;
- final curriculum-authoring UI;
- Practice player implementation;
- Collection curation;
- Membership/Booking rules;
- billing/pricing;
- wholesale import of legacy Piner runtime.

## Technical Readiness

Approved product/domain behavior is **not yet READY_FOR_IMPLEMENTATION**.

A technical handoff must still define canonical entities and IDs, current-main integration, StudentSessionContext/version binding, persistence/revisions, idempotency/concurrency, audit event contracts, read models, definition publication/effective time, import/migration of existing learner state, permission-registry wiring, and automated tests.

## Related

- `../intakes/piner-cluster-issue-12-2026-08-18.md`
- `member-authentication.md`
- `membership-continuity.md`
- `learner-collection.md`
- `../current/syllabus.md`
- `../current/session-management.md`
- `../current/registration-attendance.md`
- `../../adr/0009-running-class-syllabus-session-resolution.md`
- `../../adr/0021-learner-state-and-collection-boundary.md`

Legacy evidence remains non-authoritative:

- `feat/founder-docs-local-preview:docs/features/approved/piner-journey-architecture.md`
- `feat/founder-docs-local-preview:docs/features/approved/piner-journey-surface-semantics.md`
