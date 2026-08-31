---
title: Member Content Access Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: member-content-access
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Member Content Access feature
parent_spec: docs/features/approved/member-content-access.md
---

# Member Content Access Runtime Handoff v1

## Purpose

Authorize Slice D Piano repertoire/progression, Practice Pages, Member Content Access, temporary Premium grants, and staff-curated preview runtime after Slices A-C provide canonical learner/catalog/delivery truth.

## Scope

Implement exact persistence, lifecycle, access evaluator/projections, member/staff contracts, typed Piano Policy, safe Media delivery boundary, sequential milestones, preview replace/convert, and durable capture/reveal separation.

## Non-goals

No automated recommender, unapproved milestone names, global Student level, generic entitlement/rules engine, detailed Specialty delivery/accounting, physical Open Studio access, time-only extension, exact non-digital 14-day benefit, Piner visual/CSS implementation, Workforce Qualification, remote migration, or deploy.

## Dependencies and prerequisites

Require locally integrated Student/Guardian/House Membership/Subscription/Specialty Entitlement (B), Syllabus/Specialty/Session/Media links (A), and Attendance/Diary/StaffMember learning evidence (C). Consume Policy Center, Access Control, audit/errors/time. Slice D precedes Open Studio Piano `CHUYEN_DE` Listing validation.

## Module and ownership boundary

Learning Catalog owns Piano repertoire/profiles/milestone specs and Practice Page metadata. Learner Progress owns Student repertoire progress/achievements. Member Content owns temporary grants, preview assignments, access evaluator, and member projections. Media owns assets/authorized representations; other modules are referenced only through contracts.

## Canonical model and contracts

Implement tables/fields from ADR 0030 and parent spec with UUIDv7 IDs, status/revision/timestamps, media foreign references, and these constraints:

- `CHUYEN_DE` repertoire requires compatible Specialty Module;
- profile version/class/milestone count; milestones unique by profile/number; Hành Trình exact labels/order;
- repertoire milestone spec unique by repertoire/milestone;
- Student progress unique by Student/repertoire;
- non-voided achievement unique by progress/milestone and sequential;
- practice page unique by Syllabus/page number;
- Premium grant scope/path shape and valid half-open interval;
- exactly one ACTIVE preview per Student/Path.

Protected Practice Media uses asset-level `PUBLIC | PROTECTED_MEMBER` delivery classification. New sheet, worksheet, and nullable right-hand-safe worksheet references require ready `PROTECTED_MEMBER` assets. Protected bytes come only from one dedicated private member-media R2 binding whose configured bucket identity must match the Media Asset; they are streamed through the contextual authenticated MEMBER route after current Parent/Student/publication/capability checks. V1 is image-only (`image/webp | image/png | image/jpeg`), same-origin, private/no-store, and has no public/signed URL, raw MediaAsset route, Range, HEAD, CORS, or fallback from missing right-hand-safe media to the full worksheet. Staff ingest, object cutover, bucket creation, and production binding are later rollout work.

Commands: manage/publish/retire repertoire/profile/milestone/spec/practice pages; start/stop progress; achieve/void milestone; issue/revoke temporary grant; assign/replace/convert preview. Queries: evaluate capability; Hành Trình library; repertoire/progress detail; staff learner-content context; authorized Practice Page representation.

Access evaluator output exactly includes resource, `FULL | BASELINE | PARTIAL_PREVIEW | LOCKED_DISCOVERABLE | HIDDEN`, capability decisions, stable reasons, governing Policy/version, and `UPGRADE_PREMIUM | ADD_SPECIALTY | RENEW_SUBSCRIPTION | NONE`. It is pure over canonical inputs/as-of time and mutates no learning/commercial truth.

For V1 Specialty content, `FULL` requires an active Specialty Entitlement and compatible active Path Subscription. Preview/Open Studio exposure cannot satisfy either predicate. Keep the predicates in the typed member-content decision layer so later approved Policy can evolve access without changing entitlement history.

## Persistence and migration

Slice D adds target tables after catalog/learner foundations. Published/referenced catalog versions are immutable/retirable. Milestone correction voids; no hard delete. Active preview uniqueness uses a D1-safe partial/normalized constraint. Do not recreate `student_trials`, duplicate free Syllabus, or store `Diary.isPremium`/`Attendance.isPremium`.

## Access and trust boundary

- Parent/member requires authenticated Parent + active Guardian + target Student and gets only evaluator-approved metadata/media representation.
- Staff catalog uses BO entry + `catalog.learning.manage`; preview uses `student.content_preview.manage`; learner reads use `student.profile.view`; milestone/evidence capture uses existing `session.evidence.submit` in authorized Session context.
- Policy uses BO entry + `learning.policy.manage @ GLOBAL`.
- UI masking, source URLs, IDs, learning-owner role, or preview assignment alone never authorize unrestricted bytes.

## Lifecycle and time

Progress `ACTIVE -> COMPLETED | STOPPED`; completion derives when all required milestones are achieved. Achievement may be voided with reason; current milestone derives. Grant and preview validity use effective time, Center context where policy-targeted, and UTC record instants. Preview moves `ACTIVE -> REPLACED | CONVERTED | EXPIRED`; full entitlement wins immediately without erasing assignment history.

## Mutation safety, idempotency, and concurrency

Achievement validates predecessor and inserts achievement/progress completion/audit/receipt in one finite batch. Void correction preserves original and recomputes derived progress. Preview replacement atomically ends old ACTIVE and creates new; conversion atomically records full-entitlement consequence. Grant/revoke is atomic/audited. Expected revisions reject concurrent catalog/progress edits. Generic receipt semantics follow the shared plan.

## Audit and provenance

Events: `PIANO_REPERTOIRE_PUBLISHED|RETIRED`, `PIANO_MILESTONE_ACHIEVED|VOIDED`, `STUDENT_REPERTOIRE_STARTED|COMPLETED|STOPPED`, `PREMIUM_ACCESS_GRANTED|REVOKED`, `MEMBER_CONTENT_PREVIEW_ASSIGNED|REPLACED|CONVERTED`. Record actor/system, Student/resource, Session/Diary assessor source, policy/source/reason, before/after references, effective/record time, correlation; exclude unnecessary child data and protected content bytes.

## Policy and configuration implications

Implement only `piano.practice_access.v1` exact payload/default from the shared plan. Member Content owns validation/evaluation; Policy Center owns versions. Repertoire classification and sequence are invariant; staff preview/milestone decisions are operational; Media bindings are deployment config.

## Team Surface Decision

```yaml
surface: DUAL
primary_device: MOBILE
tos:
  app_family: LOP_HOC
  entry_context: authorized learner/session context
  footer_items: []
  theme: inherited LOP_HOC
  primary_action: milestone and preview capture
  capture_requirements: [canonical repertoire selection, reasoned correction]
bo:
  sidebar_group: Learning
  subnavigation: Catalog and Member Content
  primary_layout: SPLIT_VIEW
shared:
  permission_context: catalog.learning.manage/student.content_preview.manage/student.profile.view
  cross_domain_links: Student, Syllabus, Specialty, Media, Session, Diary
founder_layout_review: PENDING
```

Core runtime only; Piner/TOS/BO visual implementation is Slice F.

## Errors and observability

Use `MEMBER_CONTENT_ACCESS_DENIED`, `MEMBER_CONTENT_PREVIEW_CONFLICT`, `PIANO_MILESTONE_SEQUENCE_INVALID` plus existing validation/not-found/forbidden/stale/idempotency/policy/media/dependency errors. Log decision reason codes/correlation, never paid bytes or unnecessary learning narrative.

## Required tests

Cover exact classes/profile counts/Hành Trình labels; no invented labels/global level; Specialty requirement; milestone spec uniqueness; sequential achievement, retry/race, void/rederive/completion; history after lapse; exact Free/preview/full capability matrices; action semantics; grant scope/time/revoke/no redundant grant; one active preview, replacement/conversion/expiry; full override; staff/guardian/scope denies; media representation cannot leak originals; Policy version history; audit/receipt atomicity; fresh migration/integrity.

## Validation commands

Run full `npm run verify`, fresh migrations, feature validators, and member-content policy/security/concurrency/integration tests. No remote D1/storage/deploy action is authorized.

## Rollout and rollback safety

Slice D follows A-C. Catalog/profile seed data requires separate exact review; absence of unapproved milestone labels is a gate. Cutover requires no legacy Trial/content-access reads, safe Media authorization, preserved learning truth, and independent audit. Production backup/traffic authorization is separate.

## Implementation stop conditions

Do not seed unapproved Khởi Hành or Chuyên Đề milestone names; their absence does not block schema/evaluator implementation. Stop only the affected seed portion if a task explicitly requires complete named seed content. Also stop for ambiguous Syllabus/Specialty/Media resolution, recommendation automation, generic rules, client masking of paid originals, physical Open Studio entitlement, new Policy fields, or non-atomic/multi-database work.

## Definition of Done

Slice D schema/modules/evaluator/contracts/tests are locally integrated with exact access matrices, durable progression/preview history, secure media representation, full verification, and no unresolved P0/P1 drift.

## Independent audit

A fresh reviewer compares ADR/spec/shared plan/handoff with schema/source/tests, Policy matrices, permissions, and media-delivery security before merge or environment mutation.
