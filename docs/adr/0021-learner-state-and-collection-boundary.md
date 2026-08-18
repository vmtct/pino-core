# ADR 0021: Canonical learner state, versioned Journey definitions, and Collection publication

## Status

Accepted

Date: 2026-08-18

## Context

Pre-Governance Piner work contained strong product semantics for learner progression and learner-facing outcomes, but mixed curriculum definitions, progress state, Evidence, Assessment, Achievement, Artifact, media, membership gating, and UI projections inside one legacy cluster.

Current Governance v1 requires those concerns to have explicit canonical ownership, versioning, access control, lifecycle, audit, and mutation boundaries before implementation.

The Founder has approved the reconciliation direction for `learner-journey` and `learner-collection`.

## Decision

### 1. One canonical learner state, many projections

Learner progress is owned canonically in `pino-core`. Piner Journey, TOS Daily Operations, physical progress boards, Collection context, and future Pinoria are projections of shared canonical facts rather than independent progress stores.

### 2. Four learning clocks remain distinct

The architecture keeps these clocks separate:

- Enrollment Cycle;
- Learning Block;
- Attended-Session Counter;
- Term / Kỳ.

No generic `cycle` field may silently stand in for all four.

Rolling enrollment is canonical across Paths. Commercial renewal does not reset Journey history automatically.

### 3. Learning concepts remain distinct

The platform preserves separate semantics for:

- Syllabus;
- Session;
- learner-specific Session context;
- Attendance;
- Evidence;
- Assessment;
- Achievement;
- Artifact;
- Journey Progress.

Attendance may drive a Path-specific approved rule but is not universal mastery.

### 4. Journey definitions are versioned curriculum definitions

Topology, levels, checkpoints, prerequisites, worksheet-to-skill mapping, specialty branches, learning blocks, milestone criteria, Path-specific progression grammar, EVI profile references, and presentation metadata are versioned definitions owned by the learning/Journey capability.

Ordinary curriculum-definition changes affect future interpretation and do not rewrite historical learner state.

Not every curriculum value is a generic Policy Center field. A definition is promoted into business Policy only when its owning feature intentionally models it as time-varying policy.

### 5. EVI remains inside the Learner Journey capability for v1

EVI is a developmental-assessment framework family related to Journey but distinct from Journey progression.

Closed EVI snapshots are immutable point-in-time assessments tied to the profile/version used at capture. EVI is not mechanically derived from Journey level.

A separate EVI featureId is deferred unless later complexity proves an independent lifecycle/ownership boundary is needed.

### 6. Legacy numeric baselines may seed first versioned definitions only where already settled

Current Piner product evidence may be used to seed v1 versioned definitions when a baseline is already materially settled, but the import is data/configuration work rather than architecture truth.

Unknown or explicitly unfinished values must remain unset instead of being invented. In particular, Little Piner Piano exact level count remains open until its curriculum definition is confirmed.

### 7. Collection is item-first and publication is the default vesting boundary

Collection owns learner-facing `Collection Item` and child `Collection Representation` semantics.

Evidence is not Collection by default. A representation becomes learner-owned/vested by default when an authorized curation/publish action makes it learner-visible.

Before publication, a curation draft may be corrected or discarded without creating learner ownership.

If the source domain independently awards an Achievement or Artifact earlier, that source object may already be durable; Collection publication does not create or revoke that source-domain ownership.

### 8. Published Collection history is durable across Membership pause/end

Current Membership may gate future/unowned representations, but pausing or ending Premium does not automatically revoke already vested Collection representations.

`owned historical representation` and `future entitlement-gated representation` are distinct states.

### 9. Post-publication unpublish is exceptional

After learner publication/vesting, `unpublish` is not a routine editorial cleanup action. It is reserved for privacy/safety, legal/consent, or material correction cases and requires an explicit reason and audit.

Where possible, removing a media representation should preserve the learner-facing item/Achievement context rather than pretending the historical outcome never existed.

### 10. Staff mutations use canonical TOS Access Control

Journey and Collection protected actions authorize through canonical User + Permission + Scope + Context. Job title, UI visibility, staff email, and client-supplied IDs do not authorize mutations.

Parent/learner reads use member-session + current Parent→Student relationship authorization, not TOS RBAC.

## Rationale

This keeps the pedagogical model expressive enough for PINO's different Paths while preventing five common forms of drift:

- commercial cycles resetting learning history;
- frontend projections becoming competing progress stores;
- raw Evidence leaking into learner-facing Collection;
- Membership expiry erasing already earned outcomes;
- curriculum edits silently changing the meaning of historical progress.

Publication is chosen as the default Collection vesting point because it is the first explicit moment PINO intentionally presents the representation as learner-owned value. Draft curation remains operational work until then.

## Consequences

Positive:

- rolling enrollment and Path-native progression remain first-class;
- historical interpretation survives curriculum changes;
- Daily Operations can produce facts once for multiple projections;
- Collection can mix representations without duplicating items by access tier;
- learner-owned outcomes survive Membership changes;
- privacy/safety withdrawal remains possible without normalizing destructive history editing.

Trade-offs:

- technical readiness must model version references and learner-specific Session context explicitly;
- Journey mutations require idempotency/concurrency rules rather than simple frontend counters;
- Collection publication requires a real curation/publish lifecycle and audit;
- old legacy Piner progress/Collection state cannot be copied wholesale into canonical persistence.

## Invariants

- one Student remains the learner identity across commercial renewal and access changes;
- four clocks remain separate;
- Attendance, Evidence, Assessment, Achievement, Artifact, and Journey Progress remain distinct;
- historical progress is interpretable against its definition version;
- EVI snapshot is not Journey level;
- raw Evidence is not learner-visible Collection by default;
- publication is the default Collection representation vesting point;
- Membership Pause/end does not erase vested Collection history;
- post-publication removal is exceptional and auditable;
- learner reads and staff mutations use their respective canonical authorization boundaries.

## Migration / rollout

No runtime/migration is authorized by this ADR alone.

Technical readiness for `learner-journey` and `learner-collection` must define persistence, IDs, current-main integration, versioning/effective-time, transactions, idempotency, audit, permission registry integration, privacy handling, read models, and any import strategy.

Legacy Piner docs/prototype remain evidence and must not be cherry-picked as runtime authority.

## Supersedes / superseded by

Does not supersede ADR 0008 or ADR 0009. It adds the canonical learner-state and learner-facing Collection boundary above their existing Media and Session/Syllabus decisions.

## Related

- `../features/approved/learner-journey.md`
- `../features/approved/learner-collection.md`
- `../features/approved/membership-continuity.md`
- `../features/approved/member-authentication.md`
- `0008-r2-media-foundation.md`
- `0009-running-class-syllabus-session-resolution.md`
