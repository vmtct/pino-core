---
title: Learner Collection
feature_id: learner-collection
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: APPROVED_NOT_IMPLEMENTATION_READY
canonical_repo: pino-core
authority: Founder-approved learner-facing Collection, publication, retention, and curation boundary
surfaces: piner, pino-core, pino-team-os
related_adrs: docs/adr/0008-r2-media-foundation.md, docs/adr/0021-learner-state-and-collection-boundary.md, docs/adr/0029-learner-delivery-greenfield-ontology.md
code_modules:
---

# Learner Collection

> Greenfield rebaseline: learner-owned Collection semantics remain approved, while future Membership/Session/Attendance integrations must use the ADR 0029 commercial and participation contracts. Current disposable learner rows are not Collection migration authority.

## Intent

Define the canonical learner-facing Collection of intentionally surfaced outcomes without exposing raw operational Evidence and without tying durable learner ownership to current Membership access.

The governing doctrine is:

> Collection is curated learner value, not a raw Evidence feed.

## Boundary

Learner Collection owns durable learner-facing `Collection Item` and child `Collection Representation` semantics.

Collection may reference artwork, recordings, performance outcomes, Achievement/milestone context, meaningful learner moments, durable Artifact context, and canonical Media assets.

It does not own raw Evidence capture queues, staff-only assessment/review notes, Journey progression/Achievement award rules, Practice submission itself, Membership lifecycle, generic R2 storage plumbing, Session/Booking/Attendance truth, or billing.

## Item-first model

### Collection Item

A durable learner-facing outcome/context owned by one canonical Student.

Conceptually it retains:

- canonical item ID;
- Student owner;
- title/type;
- source Path/Journey/Session context where relevant;
- occurred time and learner publication time;
- relationship to Achievement/Artifact where applicable;
- publication/retention provenance.

### Collection Representation

A learner-visible child representation of the item, for example:

- artwork image;
- curated portfolio photo;
- learner-with-artwork image;
- audio recording;
- performance video;
- detail image;
- portfolio treatment.

One Collection Item may have multiple representations with different entitlement/retention states.

Khám Phá/Premium metadata may affect representation access, but access tier must not split one learner outcome into duplicate top-level Collection items.

R2 paths/URLs/media IDs are references, not Collection identity.

## Evidence and Practice boundary

Evidence is operational proof. Collection is intentional learner-facing value.

Default flow:

`Evidence -> optional authorized curation -> Collection draft -> publish -> learner-visible Collection`

Rules:

- not every Evidence record becomes Collection;
- internal notes, review status, rejection reasons, audit logs, and raw queues remain private operational state;
- leaving Evidence as `Evidence only` is a valid terminal outcome for Collection purposes;
- one Collection Item may reference one or more eligible Evidence/media sources without exposing their operational information architecture.

Practice follows the same boundary:

`Practice submission -> Evidence candidate -> optional curation -> Collection`

Publishing a Practice recording to Collection does not itself increase Journey level or award an Achievement.

## Publication is the default vesting moment

A Collection Representation becomes learner-owned/vested by default when an authorized `publish` action makes it learner-visible.

Before publication:

- curation state is operational draft;
- it may be corrected/discarded without creating learner ownership;
- a preview inside staff tooling is not learner publication.

After publication:

- the representation is historical learner value;
- Membership Pause/end does not automatically revoke it;
- later entitlement changes apply to future/unowned representations, not retroactively to already vested representations.

If an underlying Achievement or Artifact was independently awarded before Collection publication, that source-domain object may already be durable. Collection publication does not create, revoke, or redefine the source-domain ownership.

## Retention and access

Collection distinguishes at least:

- vested/owned historical representation;
- current-entitlement representation that has not yet vested;
- future/unowned gated representation;
- withdrawn representation for privacy/safety/legal reasons;
- unavailable media while item context remains valid.

Rules:

- Membership Pause/end never deletes Collection Item ownership or vested representations by itself;
- never-Premium learners must not receive fabricated Premium history merely to show locks;
- future/unowned Premium representation access is resolved by Collection's approved representation-access contract using canonical Membership state;
- current Membership state and historical ownership are separate inputs.

## Unpublish and correction

Post-publication `unpublish` is **exceptional**, not normal editorial cleanup.

Allowed reasons include:

- privacy/safety concern;
- consent/legal withdrawal;
- materially incorrect learner attribution/content requiring correction;
- another explicitly governed safety/correction case.

Rules:

- an explicit reason is required;
- authorization and audit are mandatory;
- destructive history deletion is not the default;
- where safe, remove/replace the affected Representation while preserving the Collection Item/Achievement context;
- correction creates provenance linking old/new representation or material state rather than silently rewriting what was previously learner-visible.

Routine editorial fixes should occur before publication whenever possible.

## Privacy boundary

A Collection representation containing other children/participants is not automatically visible merely because the active Student appears in the source media.

Publication must reference a representation that the owning privacy/consent rules permit for the target Student/member audience.

If privacy/consent state later requires withdrawal, the privacy/safety exception may hide/remove the representation while preserving learner historical context where lawful and safe.

Exact consent/privacy policy schema is technical-readiness or a separately governed privacy feature; Collection must not invent permissive defaults.

## Access Control

### Parent/member read

Piner Collection reads require:

`valid member session -> canonical Parent -> currently authorized Student -> Collection item/representation visibility rule`

A caller-supplied Student/item/media ID never proves ownership.

Raw Evidence, staff notes, internal moderation state, and audit data are excluded from the member read model.

### TOS permissions

Approved permission keys:

- `collection.item.view`
- `collection.item.curate`
- `collection.item.publish`
- `collection.item.unpublish`
- `collection.item.correct`

Approved scopes:

| Permission | Valid scopes | Context rule |
|---|---|---|
| `collection.item.view` | `GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS` | target Student/item/source context must resolve inside canonical scope |
| `collection.item.curate` | `GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS` | source Evidence/media must belong to the target Student/context; staff-only curation never grants learner visibility |
| `collection.item.publish` | `GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS` | publish requires eligible draft/source, correct Student ownership, and privacy/visibility checks |
| `collection.item.unpublish` | `GLOBAL`, `CENTER`, `PATH` | exceptional post-publication action; explicit reason required; RUNNING_CLASS is intentionally insufficient |
| `collection.item.correct` | `GLOBAL`, `CENTER`, `PATH` | material historical correction; explicit reason/provenance required; RUNNING_CLASS is intentionally insufficient |

The absence of a permission grant denies the action. Job titles, UI controls, email allowlists, and client-supplied role/permission claims are not authorization.

## Lifecycle and time

Collection preserves separate timestamps for source occurrence and learner publication.

Conceptual lifecycle:

`candidate/source -> curated draft -> published -> [exceptional withdrawn/unpublished | corrected/replaced]`

Technical readiness may refine state names but must preserve:

- draft versus learner-visible distinction;
- learner publication/vesting time;
- post-publication provenance;
- correction/replacement lineage;
- historical item context even when a media representation becomes unavailable or withdrawn where safe.

## Mutation safety

Implementation must protect against:

- duplicate curation from the same source creating accidental duplicate learner items/representations;
- two publishers racing on the same draft;
- repeated publish/unpublish/correct commands producing duplicate effects;
- concurrent replacement losing provenance;
- cross-Student media attachment;
- publication without required privacy/visibility eligibility;
- learner-visible state diverging from audit/media references through partial writes.

Exact idempotency key, uniqueness, revision, and D1 transaction strategy belongs to technical readiness.

## Audit and provenance

Material events include at least:

- Collection item/draft curated;
- representation attached/replaced;
- item/representation published to learner;
- representation/item exceptionally unpublished/withdrawn;
- material correction;
- privacy/safety withdrawal where applicable.

Audit records actor/system source, target Student/item/representation, source provenance, before/after material state, reason where required, occurred/published/record time as relevant, and request/correlation context.

Internal audit is not surfaced to Piner.

## Policy / configuration classification

### `INVARIANT`

- Collection is learner-facing curated value, not raw Evidence;
- Item and Representation are distinct;
- publication is the default Representation vesting boundary;
- Membership Pause/end does not erase vested history;
- post-publication unpublish is exceptional and audited;
- R2/media identifiers are not Collection identity;
- Practice submission does not auto-create Collection or Journey progress.

### `POLICY`

Representation-access/retention rules may vary by representation/source type and current Membership state. Collection owns validation/decision semantics for those rules.

Privacy/consent policy remains separate from generic Premium gating and may override representation visibility.

### `OPERATIONAL_DECISION`

Authorized staff curation, publish, correction, and exceptional withdrawal are operational decisions constrained by the invariant/policy model.

## Error / failure concepts

Technical readiness must define stable outcomes for:

- member Student/item authorization failure;
- TOS permission/scope/context denial;
- representation locked/not entitled;
- media unavailable;
- source Evidence missing/ineligible;
- duplicate/idempotent curation/publish;
- stale/concurrent update;
- privacy/consent withdrawal;
- invalid lifecycle transition;
- cross-Student source attachment;
- dependency unavailable.

Piner should preserve safe item context when a representation is unavailable, without fabricating media or leaking staff diagnostics.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. Core owns canonical Collection Item/Representation identity for one canonical Student; Evidence, Journey/Artifact and Media remain referenced owning-domain facts rather than competing Collection identity.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. Parent/member reads require current Parent→Student/resource authorization; staff curation/publication/correction uses canonical TOS permissions, approved scopes and server-side context checks. Raw Evidence/audit remains outside the member trust zone.

### F3. Lifecycle and Time

COMPLETE. Source occurrence, curated draft, learner publication/vesting, exceptional withdrawal and correction/replacement lineage remain distinct, and Membership Pause/end does not erase vested history.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE in product contract. Duplicate curation/publish, concurrent publication/replacement, cross-Student attachment and partial media/audit divergence require database-authoritative idempotency/revision/transaction protections in technical readiness.

### F5. Audit and Change Provenance

COMPLETE. Curation, representation attachment/replacement, learner publication, exceptional withdrawal and material correction retain actor/source/Student/item/reason/time provenance.

### F6. Policy, Configuration, and Decision Ownership

COMPLETE. Collection invariants, representation-access/retention policy, privacy/consent policy dependency and staff operational decisions are explicitly separated.

### F7. Errors, Observability, and Operational Failure

COMPLETE in product contract. Stable authorization, entitlement, media/source, duplicate/stale, privacy, transition and dependency failures are required while Piner preserves safe item context without leaking internal diagnostics.

## Acceptance Criteria

- Collection is grouped by learner Item, not access tier;
- one Item may contain multiple Representations with different access states;
- raw Evidence/staff notes never become learner UI by default;
- Practice submission does not automatically become Collection or Journey progress;
- publication is the default learner vesting point;
- vested historical Collection survives Membership Pause/end;
- future/unowned gated content remains distinguishable from owned history;
- post-publication unpublish is exceptional, reasoned, authorized, and audited;
- Parent reads are member relationship/resource authorized;
- staff curation/publish/correction uses approved TOS Access Control;
- media paths/URLs do not become Collection identity;
- no prototype/legacy UI state becomes canonical Collection truth.

## Non-goals

- Journey progression/Achievement award rules;
- raw Evidence workflow;
- Practice player/submission implementation;
- Membership lifecycle;
- generic media-upload/R2 infrastructure;
- final visual design;
- full privacy/consent domain design.

## Technical Readiness

Approved product/domain behavior is **not yet READY_FOR_IMPLEMENTATION**.

A technical handoff must define canonical entities/IDs, current-main Evidence/Media/Journey integration, publication/retention persistence, entitlement/visibility decision contract, privacy dependency, revisions/idempotency/transactions, audit events, Piner read model, TOS permission-registry wiring, and migration/import strategy.

## Related

- `../intakes/piner-cluster-issue-12-2026-08-18.md`
- `member-authentication.md`
- `membership-continuity.md`
- `learner-journey.md`
- `../current/registration-attendance.md`
- `../../adr/0008-r2-media-foundation.md`
- `../../adr/0021-learner-state-and-collection-boundary.md`

Legacy evidence remains non-authoritative:

- `feat/founder-docs-local-preview:docs/features/approved/piner-collection-access.md`
