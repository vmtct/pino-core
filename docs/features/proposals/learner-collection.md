---
title: Learner Collection
feature_id: learner-collection
document_type: FEATURE_SPEC
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Governance reconciliation proposal from Piner issue #12; legacy Collection docs are evidence only
surfaces: piner, pino-core, pino-team-os
related_adrs: docs/adr/0008-r2-media-foundation.md
code_modules:
---

# Learner Collection

## Intent

Define the canonical learner-facing collection of intentionally surfaced outcomes without exposing raw operational Evidence and without tying durable learner ownership to current Membership access.

The strongest reusable finding from legacy Piner Collection work is:

> Collection is curated learner value, not a raw Evidence feed.

This proposal salvages that product model while re-deriving canonical entities, access, curation, audit, and lifecycle against current Core governance.

## Boundary

Learner Collection owns durable learner-facing outcome/item semantics and their learner-visible representations.

It may reference:

- Artwork/creative outcomes;
- recordings/performance outcomes;
- Achievement/milestone context;
- meaningful learner moments;
- durable Artifact context;
- curated media representations stored through the canonical media layer.

It does not own:

- raw Evidence capture queues;
- staff-only assessment/review notes;
- Journey progression/Achievement award rules;
- Practice submission itself;
- Membership lifecycle;
- general R2/media storage plumbing;
- Session/Booking/Attendance truth.

## Item-first information architecture

Legacy evidence strongly supports grouping Collection by learner item/outcome rather than by access tier.

Conceptually separate:

### Collection Item

A durable learner-facing outcome/context owned by one canonical Student.

Potential semantics include:

- canonical item ID;
- Student owner;
- title/type;
- source Path/Journey/Session context;
- occurred/published time;
- relationship to Achievement/Artifact where applicable;
- curation/publication state;
- durable ownership/retention state.

### Collection Representation

A learner-visible representation/media child of the item, for example:

- artwork image;
- curated portfolio photo;
- learner-with-artwork image;
- audio recording;
- performance video;
- detail image;
- portfolio treatment.

One Collection Item may have multiple representations with different entitlement/retention semantics.

Free/Khám Phá versus Premium metadata may affect representation access, but it should not fragment one learner outcome into duplicate top-level Collection items.

## Evidence is not Collection

Evidence is operational proof. Collection is intentional learner-facing value.

Therefore:

`Evidence -> optional curation/publish decision -> Collection Item/Representation`

Rules proposed from legacy evidence:

- not every Evidence record becomes Collection;
- internal notes, review status, rejection reasons, audit logs, and raw queues remain private operational state;
- one Collection Item may reference one or more Evidence/media sources without exposing their operational information architecture;
- leaving an Evidence record as `Evidence only` is a valid terminal outcome for Collection purposes.

## Practice submission boundary

A Practice recording submission begins as an Evidence candidate, not as Collection.

Proposed flow:

`Practice submission -> Evidence candidate -> optional authorized curation -> learner-visible Collection representation/item`

Curating a Practice recording into Collection:

- does not automatically increase Journey level;
- does not automatically create Achievement;
- does not rewrite the underlying raw submission/evidence;
- should preserve meaningful learner context such as piece/resource/date/Journey context where useful.

## Durable ownership and access

Legacy evidence distinguishes current entitlement from already vested learner-owned history.

Proposed doctrine:

- current Membership access may control future/unowned Premium representations;
- pausing/ending access does not automatically delete learner-owned historical Collection items/representations that have already vested;
- owned historical Premium representation and locked future Premium representation are distinct states;
- never-Premium learners must not receive fabricated Premium history merely to show locks;
- exact representation entitlement/vesting rules must be approved explicitly rather than inferred from UI tier labels.

This proposal depends on `membership-continuity` for lifecycle provenance but Collection owns its own retention/representation-access semantics.

## Publication and curation lifecycle

A future Collection lifecycle should distinguish at least:

- internal candidate/source exists;
- curated draft learner item/representation;
- published/learner-visible;
- hidden/unpublished where allowed;
- corrected/replaced representation while preserving history/provenance.

Destructive deletion of historically learner-owned outcomes should not be the default operational tool.

Exact state names and whether unpublish is permitted for every item type are Founder/technical-readiness decisions.

## Access Control

### Parent/member read

Piner Collection reads require:

`validated member session -> canonical Parent -> currently authorized Student -> Collection visibility/representation access rule`

A client-supplied Student/item/media ID never proves ownership.

### TOS curation/publish

Candidate permission families for Founder review:

- `collection.item.view`
- `collection.item.curate`
- `collection.item.publish`
- `collection.item.unpublish`
- `collection.item.correct`

These keys are **proposed only**.

Likely scope model:

- view/curate/publish/unpublish may use `GLOBAL | CENTER | PATH | RUNNING_CLASS` when canonical source context supports it;
- correction may require stronger scope/privilege depending on whether published learner history is being changed;
- staff contextual policy may additionally require assignment to the relevant RunningClass/Session for ordinary evidence-derived curation.

Exact keys/scopes/context must be closed before approval.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity — GAP

Need to define canonical Collection Item/Representation IDs and ownership in `pino-core`.

R2 media object identity is not Collection identity. Collection may reference canonical media assets but must not use storage paths/URLs as learner-item identity.

Need to resolve relationships to Evidence, Achievement, Artifact, Session, Journey, and Practice submission.

### F2. Access Control, Actor Context, and Trust Zone — GAP

Need to close:

- exact staff permission registry/scopes/context;
- Parent/member read ownership;
- learner-visible versus staff-only fields;
- publish/unpublish/correction privileges;
- privacy behavior for media containing children/other participants;
- explicit deny cases.

### F3. Lifecycle and Time — GAP

Need exact semantics for:

- candidate/draft/published/unpublished/corrected states;
- learner ownership vesting moment;
- published-at versus occurred-at;
- representation replacement/versioning;
- retention after Membership Pause/end;
- handling historical item when source media is withdrawn for privacy/safety reasons.

### F4. Mutation Safety, Idempotency, and Concurrency — GAP

Need rules for:

- duplicate curation from the same Evidence/submission;
- two staff publishing the same candidate;
- representation replacement under concurrent edits;
- idempotent publish/unpublish/correct commands;
- transaction boundary for learner-visible state + audit + media references;
- prevention of cross-Student media/item attachment.

### F5. Audit and Change Provenance — GAP

Material events likely include:

- item curated/created;
- representation attached/replaced;
- learner publication;
- unpublish/hide;
- correction;
- privacy/safety withdrawal where applicable.

Audit must record actor, target, before/after material state, source provenance, timestamp, and request/correlation context without exposing secrets/internal notes to Piner.

### F6. Policy, Configuration, and Decision Ownership — GAP

Need to classify:

- what becomes learner-owned versus merely visible while entitled;
- access/retention by representation type;
- default curation rules by Path/source;
- whether certain safe automatic system curation is permitted;
- privacy/consent rules versus operational decisions;
- presentation metadata versus domain state.

Collection access policy must not be hard-coded from generic `Premium` labels alone.

### F7. Errors, Observability, and Operational Failure — GAP

Need stable outcomes for:

- unauthorized Student/item;
- representation locked/not entitled;
- media unavailable;
- source Evidence missing/ineligible;
- duplicate curation/publish;
- stale/concurrent update;
- privacy withdrawal;
- invalid lifecycle transition;
- dependency unavailable.

Piner degradation should preserve item context when possible without fabricating missing media or leaking staff diagnostics.

## Founder Review / Decisions Required

Before approval, close these material product choices:

1. Confirm **Collection Item + Representation** as the canonical information model, with access/retention applied at representation level rather than separate Free/Premium lanes.
2. Confirm **Evidence is never automatically Collection by default**; curation/publish is a distinct boundary.
3. Confirm **Practice submission -> Evidence candidate**, with Collection promotion optional and independent from Journey/Achievement progression.
4. Confirm the doctrine that **vested historical Collection remains after Membership Pause/end**, while future/unowned content may remain gated by representation policy.
5. Define the learner-ownership/vesting moment: on curation, on publication, on Achievement/Artifact award, or by source-type rule.
6. Confirm the broad TOS permission decomposition above and whether ordinary curation may use RUNNING_CLASS scope/context.
7. Decide whether `unpublish` is a normal editorial action or should be restricted to privacy/safety/correction cases after a learner-owned item has been published.

## Acceptance Criteria for approval direction

- Collection is grouped by learner outcome/item, not access tier;
- one item may contain multiple representations with different access states;
- raw Evidence/staff notes never leak into learner UI by default;
- Practice submission does not automatically become Collection or Journey progress;
- learner-owned historical Collection is not erased merely because Membership pauses/ends;
- current/future gated representations remain distinguishable from vested history;
- Parent reads are relationship/resource-authorized;
- staff curation/publish is server-authorized and auditable;
- R2 URL/path does not become Collection identity;
- no legacy prototype/DOM state becomes canonical Collection truth.

## Non-goals

- Journey progression/Achievement award rules;
- raw Evidence operational workflow;
- Practice player/submission implementation;
- Membership lifecycle;
- general media-upload infrastructure;
- final Collection UI visual design.

## Technical Readiness

Not ready. After Founder approval, technical readiness must define canonical entities, media/source references, publication/retention lifecycle, representation entitlement/vesting, privacy rules, TOS permissions/scopes/context, transaction/idempotency/concurrency, audit, Piner read model, and migration/import strategy.

## Related

- `../intakes/piner-cluster-issue-12-2026-08-18.md`
- `../approved/member-authentication.md`
- `../approved/membership-continuity.md`
- `learner-journey.md`
- `../current/registration-attendance.md`
- `../../adr/0008-r2-media-foundation.md`

Legacy evidence:

- `feat/founder-docs-local-preview:docs/features/approved/piner-collection-access.md`
