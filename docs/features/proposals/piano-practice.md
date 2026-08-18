---
title: Piano Practice
feature_id: piano-practice
document_type: FEATURE_SPEC
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Governance reconciliation proposal from Piner issue #12; legacy Practice docs are evidence only
surfaces: piner, pino-core, pino-team-os
related_adrs: docs/adr/0008-r2-media-foundation.md, docs/adr/0021-learner-state-and-collection-boundary.md
code_modules:
---

# Piano Practice

## Intent

Define one shared Piano Practice Resource/player system for Khởi Hành, Hành Trình, and Chuyên Đề without creating separate content systems or allowing practice UI/submission state to become Journey truth.

The legacy practice viewer is strong product/UX evidence and remains a prototype reference. Canonical resource identity, entitlement, versioning, submission, audit, and authoring must be re-derived against current Core governance.

## Boundary

Piano Practice owns:

- Practice Resource identity/version/family;
- ordered Practice Pages and resource-format metadata;
- learner practice-player read contract;
- Practice-specific access projection;
- learner Practice Submission lifecycle up to operational acknowledgement/hand-off;
- Founder/TOS Practice Resource authoring/publish semantics.

It does not own:

- Journey progression/Achievement award;
- Collection publication;
- Membership lifecycle;
- generic R2 storage;
- Session/Attendance truth;
- general Evidence/Assessment workflow;
- pricing/billing.

## Three resource families

Proposed canonical families:

- `STARTER` -> learner-facing **Khởi Hành**;
- `JOURNEY` -> **Hành Trình**;
- `SPECIALTY` -> **Chuyên Đề**.

They share one Practice Resource/Page/player architecture.

Family is curriculum/access context, not a separate technical product.

## Practice Resource and Page

A Practice Resource should preserve semantics equivalent to:

- stable canonical ID and version;
- Path/track/piece/song context;
- family;
- title/presentation metadata;
- ordered Practice Pages;
- unlock/access references;
- draft/published state;
- whether audio and recording submission are supported.

Each Practice Page may reference:

- required score/sheet image;
- optional worksheet image;
- optional reference audio;
- order/index;
- access/unlock state where needed.

Media URLs/paths are references, never resource identity.

## V1 standardized format

Legacy product evidence uses a standardized physical-sheet grammar:

- aspect ratio `176:250`;
- eight aligned horizontal rows;
- worksheet row 1..8 maps to score row 1..8;
- worksheet left 50% contains left-hand guidance;
- landscape phrase-first viewer renders score row followed by its worksheet row;
- a page may intentionally be score-only.

Recommendation: preserve this as a **versioned Practice Format Definition** such as `PIANO_SHEET_176X250_8ROW_V1`, not as a forever global invariant and not as generic Policy Center data.

Founder should upload full page assets and should not be forced to crop eight rows or hand-map coordinates for this format.

## Access projection

The latest legacy Practice policy superseded the older expired-Trial `Page 1 retained` rule.

Recommended v1 access model:

### No current Premium learning access / never Premium

- Khởi Hành remains visible/open;
- right-hand/score practice remains usable;
- left-hand worksheet guidance remains Premium-gated;
- Hành Trình/Chuyên Đề history is not fabricated if the Student never had it.

### Active Experience

Because `membership-continuity` grants the Premium learning-access class during active Experience:

- Khởi Hành open;
- Hành Trình open according to canonical Journey unlock;
- Chuyên Đề open according to its canonical entitlement/unlock;
- left-hand Premium guidance available.

### Active paid Premium

Same learning-resource access class as above, subject to real Journey/Specialty unlocks.

### Paused Premium — recommendation for Founder review

Treat Pause as **current Premium learning access inactive** for Practice:

- Khởi Hành remains open with left-hand guidance gated;
- previously real Hành Trình/Chuyên Đề resources remain visible where useful but locked;
- no historical resource is deleted;
- resume restores normal access according to current canonical unlocks.

### Experience ended / paid Premium ended

Same Practice access projection as Pause while preserving different Membership provenance:

- Khởi Hành open, left-hand guidance gated;
- previously real Hành Trình/Chuyên Đề visible/locked where useful;
- never fabricate history;
- re-entry restores normal current access without duplicating progress/resources.

This proposal intentionally does **not** retain one Journey page after access ends.

## Left-hand guidance gate

For `PIANO_SHEET_176X250_8ROW_V1`, left-hand guidance occupies the left half of the worksheet.

When not entitled:

- worksheet remains contextually visible;
- most of left-half guidance is masked/blurred by a Premium discovery treatment;
- right-hand guidance remains readable;
- this is a Practice entitlement/presentation rule, not a Membership enum;
- Founder does not configure lock rectangles per resource for this format.

Exact visual measurements from the prototype remain UI reference rather than canonical business state.

## Practice Submission

A learner recording submitted from Practice creates a canonical Practice Submission or equivalent learner-generated submission record.

It is an **Evidence candidate**, not automatic progress.

Rules:

- submit never auto-increments Journey level/checkpoint;
- submit never auto-awards Achievement;
- submit never auto-publishes to Collection;
- operational acknowledgement means PINO has received/recognized it, not that Assessment/progress occurred;
- optional later curation into Collection follows `learner-collection` publication rules;
- duplicate upload/submit retries must not create duplicate logical submissions.

Learner-facing projection may say `Đã gửi` and `PINO đã ghi nhận`; exact internal statuses remain technical-readiness work.

## Authoring boundary

Founder/TOS manages Practice content; Piner never becomes a second CMS.

Recommended authoring flow:

`draft resource -> add/reorder pages -> attach sheet/optional worksheet/audio -> map family/Journey context -> publish version`

Replacing assets or mappings after publication must preserve version/history semantics rather than silently changing what a historical learner used.

## Access Control

### Parent/member

Practice reads/submissions require:

`valid member session -> canonical Parent -> authorized Student -> current Practice entitlement/unlock -> resource/page action`

Client-provided Student/resource/page IDs never prove access.

### TOS permission proposal

Candidate keys:

- `practice.resource.view`
- `practice.resource.manage`
- `practice.resource.publish`
- `practice.submission.view`
- `practice.submission.acknowledge`

Proposed scopes:

| Permission | Proposed scopes | Notes |
|---|---|---|
| `practice.resource.view` | `GLOBAL`, `PATH` | canonical curriculum content is Path/global, not class-local |
| `practice.resource.manage` | `GLOBAL`, `PATH` | draft/version authoring |
| `practice.resource.publish` | `GLOBAL`, `PATH` | separate publish authority |
| `practice.submission.view` | `GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS` | target Student/submission context must resolve inside scope |
| `practice.submission.acknowledge` | `GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS` | acknowledgement only; does not mutate Journey/Collection |

Exact keys/scopes require Founder approval before this feature becomes authoritative.

## Platform Foundations Review

### F1 — IN_PROGRESS

Canonical Practice Resource/Page/Submission identities must be defined in Core. Media assets remain references. Journey/Collection/Membership remain external owning domains.

### F2 — GAP

Need final permission keys/scopes, Parent authorization, submission privacy/microphone boundary, explicit deny cases, and authoring/publish enforcement.

### F3 — IN_PROGRESS

Need resource draft/published/version lifecycle, page version binding, submission lifecycle/time, and behavior when Membership pauses/ends/resumes.

### F4 — GAP

Need idempotent submission upload/commit, resource publish concurrency, asset replacement/versioning, page reorder revision strategy, and protection from cross-Student submission attachment.

### F5 — GAP

Material events likely include resource version published, resource mapping changed, submission received/acknowledged, and any material submission disposition that becomes domain state.

### F6 — IN_PROGRESS

- family/access behavior = Practice-owned entitlement policy;
- sheet geometry/row grammar = versioned Practice Format Definition;
- Journey unlock = consumed from Learner Journey, not duplicated;
- Membership state = consumed from Membership Continuity;
- exact visual UI dimensions = presentation metadata/reference, not business policy.

### F7 — GAP

Need stable failures for unauthorized Student/resource, locked family/page/guidance, missing media, failed microphone/upload, duplicate submission, stale resource version, and dependency outage.

## Founder Review / Decisions Required

1. Confirm three families `STARTER / JOURNEY / SPECIALTY` with labels Khởi Hành / Hành Trình / Chuyên Đề.
2. Confirm Pause uses the same Practice access projection as ended Premium: Khởi Hành open with left-hand gated; prior real Premium resources visible/locked.
3. Confirm the latest family-based access model fully supersedes the old expired-Experience `Page 1 retained` rule.
4. Confirm `PIANO_SHEET_176X250_8ROW_V1` as a versioned Practice Format Definition rather than a permanent architecture invariant.
5. Confirm Practice Submission is an Evidence candidate only; acknowledgement never auto-progresses Journey or publishes Collection.
6. Confirm the proposed TOS permission decomposition/scopes.
7. Confirm that resource publication/versioning, not Piner hardcode, is the canonical content boundary.

## Technical Readiness

Not ready. After approval, handoff must define canonical entities, resource/version/page persistence, access resolver, Journey/Membership integration, media references, submission upload/commit contract, idempotency/concurrency, audit, TOS permissions, Piner read DTO, and migration/import of existing Canva/R2 assets.

## Related

- `../approved/member-authentication.md`
- `../approved/membership-continuity.md`
- `../approved/learner-journey.md`
- `../approved/learner-collection.md`
- `../../adr/0008-r2-media-foundation.md`
- `../../adr/0021-learner-state-and-collection-boundary.md`

Legacy evidence:

- `feat/founder-docs-local-preview:docs/features/approved/piner-practice-resources.md`
- `feat/founder-docs-local-preview:docs/features/approved/piner-practice-family-access.md`
