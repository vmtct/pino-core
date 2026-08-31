---
title: Member Content Access
feature_id: member-content-access
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved member-facing content access, Piano repertoire progression, practice, and curated preview contract
surfaces: pino-core, piner, pino-team-os
related_adrs: docs/adr/0030-piano-member-content-and-delivery-topology.md, docs/adr/0033-protected-member-media-delivery.md
code_modules:
---

# Member Content Access

## Intent

Decide what digital learning content a Student may see or use without changing canonical learning truth, commercial ownership, or physical participation access.

Doctrine:

> Capture learning truth always; reveal content through typed entitlement and Policy decisions.

## Boundary

This feature owns Piano repertoire/progression catalog, learner repertoire progress, Practice Page structure, temporary Premium Access Grants, member-content access decisions/projections, and staff-curated preview assignments.

It consumes Student/House Membership, Subscription, Specialty Entitlement, Path/Syllabus, Attendance/Diary learning history, Media, StaffMember, and Policy through owning contracts. It does not own physical Open Studio participation, Subscription accounting, Specialty price/delivery units, Attendance/Diary truth, raw media bytes, generic recommendation, or visual implementation.

## Canonical content-access decision

Inputs are Student, requested capability/resource, House Membership, active compatible Subscription, active Specialty Entitlement, effective temporary Premium Access Grant, repertoire classification, learning history/current progress, active preview assignment, and effective `piano.practice_access.v1`.

Output contains:

- `accessState: FULL | BASELINE | PARTIAL_PREVIEW | LOCKED_DISCOVERABLE | HIDDEN`;
- bounded capabilities from `VIEW_LIBRARY_CARD | OPEN_VIEWER | PAGE_1 | LATER_PAGES | RIGHT_HAND_GUIDANCE | LEFT_HAND_GUIDANCE` with allowed/locked result;
- stable access reasons and governing Policy version;
- `recommendedAction: UPGRADE_PREMIUM | ADD_SPECIALTY | RENEW_SUBSCRIPTION | NONE`.

Core returns machine semantics, not Vietnamese CTA text. Full entitlement overrides preview. PLG-relevant paywalled content normally returns `LOCKED_DISCOVERABLE`, not `HIDDEN`. Delivered media representation must honor capability decisions; unrestricted paid originals are not sent merely to be CSS-masked.

Current V1 full Specialty digital access requires both an active Specialty Entitlement and a compatible active Path Subscription. Preview and Open Studio exposure satisfy neither fact. A future typed Policy may change the access combination without rewriting entitlement history or repertoire classification.

## Capture always, reveal by entitlement

Attendance, Classroom Diary, progression, milestones, and evidence are canonical regardless of member entitlement. Subscription lapse leaves Student as House Member, preserves history/progress, and falls back to Free baseline. Do not add `isPremium` to Attendance/Diary or duplicate free Syllabus rows.

## Temporary Premium Access Grant

`premium_access_grants` stores Student, `HOUSE | PATH` scope, nullable Path according to scope, `[valid_from, valid_until_exclusive)`, `POLICY | CAMPAIGN | ADMIN` source/provenance, optional Policy version, issue/revoke actor/reason, and timestamps. Activity is derived from time; no cron state mutation is required. Normal Subscription access does not create a redundant grant. `student_trials` is not restored.

## Piano repertoire and progression

`piano_repertoire_items` owns song identity, Path, code/title, class `KHOI_HANH | HANH_TRINH | CHUYEN_DE`, optional Specialty Module, media, progression profile, status/order, and timestamps. `CHUYEN_DE` requires Specialty linkage.

Versioned `piano_progression_profiles` own class and milestone count. V1 counts are 2/10/4 for Khởi Hành/Hành Trình/Chuyên Đề. Hành Trình labels are the approved ten labels in ADR 0030; other unapproved labels are not invented. `piano_progression_milestones` is unique by profile and number.

`piano_repertoire_milestone_specs` specializes shared milestone meaning/practice Syllabus per repertoire item and is unique by repertoire item/milestone.

`student_repertoire_progress` is unique by Student/repertoire and moves `ACTIVE -> COMPLETED | STOPPED`; authorized restart creates/uses explicit provenance rather than erasing history. `piano_milestone_achievements` is durable, sequential, and voidable with actor/reason. Normal achievement N requires N=1 or non-voided N-1. Current milestone is derived. No mutable global Student level exists.

## Practice Pages and free Piano policy

`syllabus_practice_pages` is unique by Syllabus/page number and references authorized sheet/worksheet Media, a nullable separately authored right-hand-safe worksheet Media representation, and layout profile. Practice delivery assets are `PROTECTED_MEMBER`; missing right-hand-safe media is unavailable and never falls back to the complete worksheet. Layout is a viewer concern; access decisions use domain capabilities.

Without effective Premium Piano access, Khởi Hành practice/right-hand guidance remains available while left-hand guidance is locked. Hành Trình history/library remains discoverable but practice is locked absent another entitlement/preview. Chuyên Đề remains discoverable where relevant and requires compatible Specialty/Premium/preview Policy for practice. Typed `piano.practice_access.v1` owns these rules.

## Hành Trình library and curated preview

The library projects learned repertoire, current repertoire, and exactly one active targeted preview with reasons `LEARNING_HISTORY | CURRENT_LEARNING | TARGETED_PREVIEW`. It exposes repertoire/Specialty metadata, progress/milestone states `COMPLETED | CURRENT | UPCOMING`, access state/reason/capabilities, and recommended action.

`member_content_preview_assignments` is unique for one ACTIVE Student/Path assignment. V1 source is normally `STAFF`; `SYSTEM | POLICY` are reserved without automated selection. Replacement atomically marks old ACTIVE `REPLACED` and creates new ACTIVE. Full entitlement converts the assignment to `CONVERTED`; time resolution may derive/record `EXPIRED`. Targeted preview allows Page 1 and right-hand guidance, locks later pages and left-hand guidance, and returns `PARTIAL_PREVIEW`. It never creates Subscription, Specialty Entitlement, Service Unit, Enrollment, Booking, or Open Studio Pass.

## Access and trust

- Parent/member reads require authenticated Parent, active Guardian relationship, target Student ownership, and resource entitlement.
- Staff catalog mutations require `catalog.learning.manage`; preview mutation requires `student.content_preview.manage`; learner context reads require `student.profile.view`.
- Typed Policy writes require `learning.policy.manage @ GLOBAL` plus BO entry.
- Staff selection/learning accountability is not authorization by job title. IDs, UI visibility, and media URLs do not authorize access.
- Parent projections exclude staff notes, internal policy internals, unrelated learners, and unrestricted source media.

## Lifecycle, mutation safety, audit, and errors

Catalog/profile versions are immutable once referenced/published; retirement does not erase progress. Grants and previews use effective time distinct from record time. Milestone achievement/void, preview replacement/conversion, and Specialty-aware access evaluation use finite D1 batch-compatible boundaries with expected revisions and generic command receipts where retryable.

Audit events cover catalog publish/retire, grant issue/revoke, milestone achieve/void, preview assign/replace/convert, and privileged correction. State and required audit commit atomically with actor/system, Student/resource, reason, policy/version, before/after references, and correlation ID without unnecessary child PII.

Stable new errors are `MEMBER_CONTENT_ACCESS_DENIED`, `MEMBER_CONTENT_PREVIEW_CONFLICT`, and `PIANO_MILESTONE_SEQUENCE_INVALID`; existing validation, not-found, forbidden, stale-revision, idempotency, media-unavailable, and policy-unavailable errors are reused.

## Policy classification

- `INVARIANT`: capture truth independently; repertoire class is metadata; sequential milestone semantics; preview is not entitlement; no paid-media masking workaround.
- `POLICY`: typed Free baseline and targeted-preview capabilities in `piano.practice_access.v1`; effective grant parameters when issued from Policy.
- `OPERATIONAL_DECISION`: repertoire/Syllabus authoring, staff preview selection, milestone assessment/correction, ADMIN grant/revoke.
- `DEPLOYMENT_CONFIG`: bindings, storage endpoints, secrets, environment identity.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. Core owns repertoire/progression, progress, grants, practice pages, previews, and access decisions; referenced Student, commercial, Syllabus, Specialty, StaffMember, Policy, Session/Diary, and Media identities remain with their modules.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. Public is not authorized; Parent/Guardian, TOS/BO staff, and Founder policy boundaries and exact permission keys are defined.

### F3. Lifecycle and Time

COMPLETE. Catalog, progress, achievement/void, grant interval, preview, and policy effective time are explicit.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE. Achievement sequence, one active preview, grant/revoke, revisions, receipts, and atomic audit boundaries are specified.

### F5. Audit and Change Provenance

COMPLETE. Catalog, access-grant, progression, preview, and correction provenance is bounded and atomic where material.

### F6. Policy, Configuration, and Decision Ownership

COMPLETE. Exact typed Policy payload and domain interpretation are in the shared readiness plan; invariants and operational decisions remain outside Policy Center.

### F7. Errors, Observability, and Operational Failure

COMPLETE. Stable codes, correlation, redaction, safe media delivery, and fail-closed dependency behavior are defined.

## Acceptance criteria

- learning truth/history survives entitlement loss;
- DOB/commercial state never becomes content classification;
- exact access states/capabilities/actions are deterministic and typed;
- Piano profiles/milestones/progress follow ADR 0030 without invented labels/global level;
- Free baseline and preview match approved capability policy;
- exactly one persisted active preview exists per Student/Path;
- full entitlement overrides/converts preview;
- paid source media is never leaked to enforce access only in presentation.

## Non-goals

Automated recommendations, detailed Specialty delivery/accounting, time-only extension, exact non-digital 14-day benefits, Workforce Qualification runtime, Piner visual design, and physical Open Studio access.

## Technical readiness

`LOCAL_INTEGRATED`. Core now implements the registered handoff's Piano repertoire/progression, Practice Page, grant/preview, typed access decision, authorized MEMBER reads, and protected contextual media contracts with Policy, atomicity/idempotency, audit/errors, and tests. Piner/TOS/BO presentation, remote data/configuration, staging, and production remain separate release work.

## Related

- `docs/features/approved/member-content-access-runtime-handoff-v1.md`
- `docs/features/approved/learner-delivery-greenfield-technical-readiness-plan-v1.md`
- `docs/adr/0030-piano-member-content-and-delivery-topology.md`
