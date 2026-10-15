---
title: Piano Practice
feature_id: piano-practice
feature_kind: EXPERIENCE_SLICE
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved Piano Practice resource, access, submission, and authoring contract
surfaces: piner, pino-core, pino-team-os
related_adrs: docs/adr/0008-r2-media-foundation.md, docs/adr/0021-learner-state-and-collection-boundary.md, docs/adr/0029-learner-delivery-greenfield-ontology.md, docs/adr/0033-protected-member-media-delivery.md
code_modules:
---

# Piano Practice

> Greenfield rebaseline: Practice remains approved, but future commercial access and learning-participation integration must consume the ADR 0029 commercial/participation contracts rather than superseded Trial/Experience or weekly Explore semantics.

## Intent

Define one shared Piano Practice Resource/player system for **Khởi Hành**, **Hành Trình**, and **Chuyên Đề** without creating separate content systems or allowing practice UI/submission state to become Journey truth.

The learner-facing doctrine is:

> One practice system, multiple curriculum families, canonical access.

The existing Piner practice prototype remains UX evidence only. Canonical resource identity, versioning, access, submission, authoring, audit, and persistence are owned by Core and must be implemented from current `main` under a future technical handoff.

## Boundary

Piano Practice owns:

- Practice Resource identity/version/family;
- ordered Practice Pages and Practice Format Definition references;
- learner practice-player read contract;
- Practice-specific current-access projection;
- Practice Submission lifecycle through operational acknowledgement/hand-off;
- BO Staff Practice Resource draft/publish semantics, authorized by Core permissions.

It does **not** own:

- Journey progression or Achievement award;
- Collection publication;
- Membership lifecycle;
- generic R2/media storage;
- Session/Attendance truth;
- general Evidence/Assessment workflow;
- pricing/billing;
- Piner product copy CMS.

## Three resource families

Canonical families:

- `STARTER` -> learner-facing **Khởi Hành**;
- `JOURNEY` -> **Hành Trình**;
- `SPECIALTY` -> **Chuyên Đề**.

All three use one Practice Resource/Page/player architecture. Family is curriculum/access context, not a separate technical product.

### Khởi Hành

Khởi Hành is the open/freemium practice layer. It remains useful without current Premium learning access.

### Hành Trình

Hành Trình is Premium practice material tied to canonical PianoHouse Journey/repertoire progress.

### Chuyên Đề

Chuyên Đề is Premium practice material tied to a separately mapped specialty track/entitlement while using the same player and resource architecture.

## Practice Resource and Page

A Practice Resource preserves semantics equivalent to:

- canonical opaque ID;
- resource version;
- Path/track/piece/song context;
- family;
- title/presentation metadata;
- ordered Practice Pages;
- Journey/specialty unlock references where relevant;
- Practice Format Definition reference;
- draft/published lifecycle;
- whether reference audio and Practice Submission are supported.

Each Practice Page may reference:

- required score/sheet media;
- optional worksheet media;
- optional reference audio;
- order/index;
- page-specific access/unlock metadata where an approved definition requires it.

A page may intentionally be score-only. Piner must not fabricate a missing worksheet.

Media URLs, R2 object keys, and storage paths are references only; they are never Practice Resource identity.

## Versioned Practice Format Definition

The current standardized Piano format is approved as the first **versioned Practice Format Definition**, conceptually equivalent to:

`PIANO_SHEET_176X250_8ROW_V1`

Its current grammar is:

- page aspect ratio `176:250`;
- eight aligned horizontal learning rows;
- worksheet row 1..8 maps to score row 1..8;
- worksheet left 50% contains left-hand guidance;
- phrase-first landscape viewer renders score row followed by the corresponding worksheet row;
- a page may intentionally omit worksheet media.

This grammar is **not** a forever-global architecture invariant and is **not** generic Policy Center data. A materially different future sheet grammar creates a new versioned Practice Format Definition rather than silently changing historical resource interpretation.

Founder uploads complete page assets. Founder must not be required to crop eight rows or hand-map coordinates for this v1 format.

## Practice access projection

Practice consumes canonical Membership continuity plus canonical Journey/specialty unlocks. It does not derive entitlement from Piner labels.

### Never-Premium / no current Premium-learning access

- Khởi Hành remains visible/open;
- notation/right-hand practice remains usable;
- left-hand worksheet guidance remains Premium-gated;
- Hành Trình/Chuyên Đề history is not fabricated if the Student never had it.

### Active Experience

Because Membership Continuity grants the Premium learning-access class during active Experience:

- Khởi Hành is open;
- Hành Trình is open according to canonical Journey unlocks;
- Chuyên Đề is open according to canonical specialty entitlement/unlocks;
- left-hand Premium guidance is available.

### Active paid Premium

The same learning-resource access class applies, subject to actual Journey/specialty unlocks.

### Paused paid Premium

Pause uses the approved inactive-Premium Practice projection:

- Khởi Hành remains open;
- Khởi Hành left-hand guidance is gated;
- previously real Hành Trình/Chuyên Đề resources may remain visible for continuity but are locked;
- no historical resource/progress is deleted;
- Resume restores current access according to canonical unlocks.

### Experience ended / paid Premium ended

The Practice-access projection matches Pause while Membership provenance remains distinct:

- Khởi Hành open with left-hand guidance gated;
- previously real Hành Trình/Chuyên Đề visible-but-locked where useful;
- never fabricate Premium history;
- re-entry restores normal current access without duplicating learner history.

### Explicit supersession of Page-1 retention

The family-based access model **fully supersedes** the older expired-Experience rule that retained `Trang 1` of a Hành Trình resource while locking later pages.

There is no canonical `Page 1 retained / Page 2+ locked` exception in the approved v1 Practice model.

## Left-hand guidance gate

For `PIANO_SHEET_176X250_8ROW_V1`, left-hand guidance is the left 50% of the worksheet.

When current access does not include left-hand guidance:

- the complete worksheet is not delivered;
- a separately authored right-hand-safe worksheet representation may remain readable when `RIGHT_HAND_GUIDANCE` is allowed;
- if that safe representation is absent, it is unavailable and never falls back to the complete worksheet;
- the learner receives a contextual Premium explanation/CTA from presentation copy;
- Founder does not configure per-resource lock rectangles for this format.

Exact blur dimensions, mask percentages, typography, and scroll/chrome interactions remain prototype/UI reference rather than canonical business state.

## Practice Submission

A learner recording submitted from Practice creates one canonical Practice Submission or equivalent learner-generated submission record.

A Practice Submission is an **Evidence candidate**, not automatic progress.

Invariants:

- submit never auto-increments Journey level/checkpoint;
- submit never auto-awards Achievement;
- submit never auto-publishes Collection;
- acknowledgement means PINO has operationally received/recognized the submission, not that Assessment/progress occurred;
- optional Collection promotion follows `learner-collection` curation/publication rules;
- duplicate upload/submit retries must not create duplicate logical submissions.

Learner-facing copy may use `Đã gửi` and `PINO đã ghi nhận`; exact internal status names remain technical-readiness work.

## BO Staff authoring

Authorized Staff manages Practice content in BO. TOS is not the content-authoring surface, and Piner never becomes a second Practice CMS.

Conceptual authoring flow:

`draft resource -> add/reorder pages -> attach media -> choose family/format -> map Journey/specialty context -> publish version`

Published resources are versioned. Later asset/mapping changes must not silently rewrite what historical learners used.

## Access Control

### Parent/member

Practice reads/submissions require:

`valid member session -> canonical Parent -> authorized Student -> current Practice entitlement/unlock -> resource/page action`

Client-provided Student/resource/page IDs never prove access.

### TOS permissions

Approved permission keys:

- `practice.resource.view`
- `practice.resource.manage`
- `practice.resource.publish`
- `practice.submission.view`
- `practice.submission.acknowledge`

Approved scopes:

| Permission | Valid scopes | Context rule |
|---|---|---|
| `practice.resource.view` | `GLOBAL`, `PATH` | Practice curriculum content is Path/global, not RunningClass-local |
| `practice.resource.manage` | `GLOBAL`, `PATH` | draft/version authoring only; does not publish |
| `practice.resource.publish` | `GLOBAL`, `PATH` | publish authority is intentionally separate from manage/edit |
| `practice.submission.view` | `GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS` | target Student/submission must resolve inside canonical scope |
| `practice.submission.acknowledge` | `GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS` | acknowledgement only; it never grants Journey/Collection mutation authority |

Role/job-title names, email allowlists, UI visibility, and caller-provided permission claims never authorize these actions. Backend enforcement uses canonical TOS User + Permission + Scope + Context.

## Platform Foundations Review

### F1. Domain authority and canonical identity — COMPLETE

- Core owns canonical Practice Resource, Resource Version, Page, Format Definition, and Submission identities.
- Media remains referenced through the canonical media layer.
- Journey, Membership, Collection, Session, and Evidence remain separate owning domains.
- Piner is a projection/player surface, not canonical Practice storage.

### F2. Access control and trust — COMPLETE

- Parent reads/submits through member-session + Parent→Student authorization + owning-domain access checks.
- BO Staff authoring/submission actions use the approved permission registry/scopes above; BO visibility never grants authority.
- Resource visibility in UI never substitutes for entitlement or authorization.

### F3. Lifecycle and time — COMPLETE at product-contract level

- Practice resources have draft/published version semantics.
- Historical published version meaning is preserved.
- Submission occurrence/submit/acknowledge times remain distinct where needed.
- Membership Pause/end changes current access but does not rewrite historical Journey/resource history.

Exact effective-time persistence is technical readiness.

### F4. Mutation safety and concurrency — COMPLETE at requirements level

Technical implementation must guarantee:

- idempotent Practice Submission creation;
- no duplicate logical submission from retry;
- race-safe resource publish/version transition;
- ordered-page integrity;
- no cross-Student submission/resource attachment;
- no partial learner-visible publish with inconsistent page/media references.

### F5. Audit and provenance — COMPLETE at requirements level

Material events include:

- resource/version created or materially edited;
- Practice Resource published;
- published resource/version superseded;
- Practice Submission created;
- Practice Submission acknowledged.

Audit/provenance must preserve actor/system source, target IDs, material before/after state where relevant, timestamp, and request/correlation context. Learner recordings must not be copied into audit payloads.

### F6. Policy/configuration classification — COMPLETE

- family semantics = Practice domain definition;
- sheet geometry = versioned Practice Format Definition;
- Journey/specialty unlock = consumed canonical learning state/definition;
- Membership active/pause/end = consumed Membership state;
- current Practice-family access projection = Practice-owned access contract;
- learner-facing wording = Piner content/presentation;
- R2 bindings/endpoints = deployment configuration.

### F7. Errors/observability — COMPLETE at requirements level

Stable failure concepts must cover:

- unauthorized Student/resource;
- resource/page locked;
- missing/unpublished resource version;
- media unavailable;
- invalid page/order/format mapping;
- duplicate/idempotent submission;
- upload/submission failure;
- stale publish version;
- dependency unavailable.

Degraded Piner rendering must not fabricate entitlement or progress.

## Acceptance Criteria

- Khởi Hành, Hành Trình, and Chuyên Đề use one shared Practice Resource/Page/player architecture.
- `PIANO_SHEET_176X250_8ROW_V1` preserves the current physical-sheet grammar as a versioned format.
- Founder uploads full page assets and does not manually crop eight rows for the v1 format.
- Never-Premium learners receive Khởi Hành only unless real Premium history exists.
- Pause, ended Experience, and ended paid Premium keep Khởi Hành open, gate left-hand guidance, and lock previously real Hành Trình/Chuyên Đề resources.
- The obsolete expired-Experience Page-1 retention rule is not implemented.
- Active Experience and active paid Premium can use real Hành Trình/Chuyên Đề according to canonical unlocks.
- Practice Submission is an Evidence candidate and does not automatically mutate Journey, Achievement, or Collection.
- Practice authoring/publish is BO Staff-controlled through Core authorization, not TOS or Piner.
- Parent/member and BO Staff actions are server-authorized through their respective authorization models.
- Historical resource/version meaning remains interpretable after future edits.

## Non-goals

- final player pixel implementation;
- notation editor;
- general Evidence review workflow;
- automatic Journey Assessment;
- Collection curation UI;
- pricing/billing;
- offline practice;
- alternate sheet grammars beyond defining the extension/versioning mechanism.

## Technical Readiness

F0 authoring-to-player delivery is integrated. F1 explicit repertoire-access delivery is handoff-ready. Later Practice Submission/Evidence/Collection expansions remain separately gated.

The F0 technical handoff defines the bounded authoring-to-player contract. Later expansion handoffs must separately close full family entitlement behavior, Practice Submission upload/idempotency, Evidence/Collection integration, richer learner DTOs and migration/import of any legacy practice assets.

Do not copy legacy prototype DOM logic or branch-local persistence as canonical runtime implementation.

## Related

- `learner-journey.md`
- `learner-collection.md`
- `membership-continuity.md`
- `member-authentication.md`
- `../../adr/0008-r2-media-foundation.md`
- `../../adr/0021-learner-state-and-collection-boundary.md`
- `../intakes/piner-cluster-issue-12-2026-08-18.md`

## F0 Delivery Amendment — 2026-08-31

Founder narrows the first implementation increment to **BO authoring -> versioned publish -> Piner player**.

The F0 contract is load-bearing:

- Staff authors Practice content in **BO**, not TOS.
- a Practice Resource contains one or more ordered pages;
- every page requires a Sheet;
- every page may optionally include one Worksheet;
- Sheet and Worksheet are two page representations, not separate Practice Resources;
- missing Worksheet is valid and must not be fabricated in Piner;
- publish creates an immutable resource version; edits after publish create a later draft/version;
- Piner consumes published resources and never becomes a Practice CMS.

F0 intentionally defers Practice Submission/recording, Evidence review, Collection promotion, full commercial entitlement behavior and richer player interactions.

Implementation may proceed as three parallel delivery packets under the single `PSP-PIANO` owner:

1. Core runtime/publish contract;
2. BO Staff authoring UI;
3. Piner learner player.

The exact packet contract and composed acceptance test are frozen in `piano-practice-runtime-handoff-v1.md`. Any semantic change to resource/page shape, publish/version behavior, media references or authorization requires reconciliation against the current Jira Job + applicable Directives and live current-main/cross-packet facts before material continuation.

## F1 Repertoire Access Amendment — 2026-09-01

Founder approves a bounded explicit-access control path for individual Piano repertoire items. Authorized BO Staff may grant or revoke **full Practice access to one published Piano repertoire for one House Student** without mutating Subscription, Journey/progress, `CURRENTLY_LEARNING`, specialty entitlement, or Practice resource/version state.

Canonical invariants:

- Core persists immutable Student + repertoire grant history with validity, actor, reason, and revoke provenance;
- effective explicit grant authority is independent from `CURRENTLY_LEARNING` and commercial Subscription state;
- one Student/repertoire cannot carry overlapping non-revoked explicit-grant intervals in v1;
- BO authorization uses `practice.repertoire_access.manage` at `GLOBAL` or server-resolved `PATH` scope;
- caller-provided Path IDs do not prove authority;
- Founder V1 receives the permission through the protected system-role permission registry, not a PSP-PIANO hard-coded identity check;
- Piner may surface a granted repertoire as `EXPLICIT_ACCESS_GRANT`, but remains a read/player surface;
- MEMBER DTOs expose effective access/role only and do not leak internal authority provenance.

The exact F1 packet contract is frozen in `piano-practice-repertoire-access-handoff-v1.md`.