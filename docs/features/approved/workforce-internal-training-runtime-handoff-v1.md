---
title: Workforce Internal Training Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-internal-training
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved parent feature spec
parent_spec: docs/features/approved/workforce-internal-training.md
---

# Workforce Internal Training Runtime Handoff v1

## Purpose

Authorize the bounded F0 implementation of `WFM-TRAIN` as Staff learning and qualification infrastructure, beginning with Founder-reviewable TOS and BO UI and continuing to Core persistence/API only after exact re-entry.

Parent spec authority wins if this handoff conflicts with it.

## Scope

F0 is composed from three packets:

- `WFM-TRAIN/F0-TOS`: Staff `Học & Chứng nhận` / Skill Passport experience.
- `WFM-TRAIN/F0-BO`: `Workforce -> Training` module builder, assignment/readiness and sign-off management.
- `WFM-TRAIN/F0-CORE`: module/version, assignment, progress, assessment, sign-off and qualification authority.

The current UI packet may use isolated local prototype data to freeze the interaction model before Core runtime exists.

## Non-goals

- generic LMS/SCORM/xAPI platform;
- learner/student syllabus reuse;
- Staff registration/onboarding/PIN lifecycle;
- Policy Center authoring or policy authority;
- Access role/permission grants;
- Attendance, Classroom Diary, Evidence or Learning Owner mutation;
- shift scheduling/timekeeping enforcement;
- payroll/performance appraisal;
- automatic hard-blocking of operational assignment based on qualification.

## Dependencies and prerequisites

Required canonical dependencies:

- `WFM-STAFF / workforce-staff-records` at `LOCAL_INTEGRATED` for Staff target identity.
- `PLT-ACCESS / tos-access-control` at `DOMAIN_CONTRACT_AVAILABLE` for TOS/BO authorization boundaries.

`PLT-POLICY` is referenced only when a module cites policy provenance and is not required for generic training content.

`WFM-ONB` is related but not a semantic prerequisite; later onboarding may assign starter modules after Staff activation.

## Module and ownership boundary

`pino-core` owns all durable WFM-TRAIN semantics and persistence.

`pino-team-os` owns presentation/facade composition only. Team must not persist authoritative training state or infer qualification locally.

WFM-TRAIN owns Staff internal learning, assessment, sign-off and qualification truth. It must not duplicate semantic ownership from Workforce Staff, Onboarding, Policy, Syllabus, Delivery, Participation, Shift or Timekeeping domains.

## Canonical model and contracts

F0 entities:

- `TrainingModule`: stable training identity.
- `TrainingModuleVersion`: immutable published content/version.
- `TrainingAssignment`: Staff + exact ModuleVersion + assignment reason/due state.
- `TrainingProgress`: version-bound lesson/module progress.
- `TrainingAssessmentResult`: immutable attempt/result provenance.
- `TrainingSignOff`: authorized supervisory confirmation.
- `StaffQualification`: active/expired/revoked qualification outcome.

Published versions and historical assignments are immutable. Qualification outcome is explicit configuration on the published version, never inferred from names or UI progress.

## Persistence and migration

F0 Core persistence must be additive and migration-backed. Expected tables may separate module/version, assignment, progress, assessment, sign-off and qualification history if required for immutable provenance.

Required constraints include stable UUID identities, exact version references, unique/replay-safe completion effects, foreign keys to canonical Staff identity, and indexes for Staff assignment/readiness reads.

No historical Workforce migration may be rewritten. The Team UI prototype adds no database migration and is not runtime truth.

## Access and trust boundary

Authentication, surface entitlement and feature authorization remain separate.

TOS Staff reads/progress writes require an authenticated Staff session plus explicit WFM-TRAIN feature permission/scope once Core runtime is wired.

BO authoring/assignment/sign-off requires BO surface entry plus explicit WFM-TRAIN feature permission/scope. `team.bo.access` alone is never sufficient.

A learner cannot self-sign a sign-off that requires Manager/Trainer authority. Qualification cannot grant Access permissions.

Prototype/review routes must never be accepted as an authorization signal by Core.

## Lifecycle and time

Module lifecycle: `DRAFT -> PUBLISHED -> RETIRED`.

Assignment lifecycle: `ASSIGNED -> IN_PROGRESS -> COMPLETION_PENDING -> COMPLETED`.

Qualification lifecycle: `ACTIVE -> EXPIRED | REVOKED`.

Due dates and effective qualification times are stored as explicit timestamps/date semantics; user-facing date rendering follows canonical Center/local-time conventions where relevant.

Publishing a new ModuleVersion does not mutate prior assignments or completions.

## Mutation safety, idempotency, and concurrency

All material commands must use idempotency/replay protection and atomic Core transactions where multiple records change together.

Concurrent lesson completion, final assessment, sign-off and qualification creation must converge to one canonical result without duplicate qualification or audit rows.

Stale module edits/publish attempts fail explicitly rather than overwriting a newer revision.

Changed payload reuse with the same idempotency key must conflict.

## Audit and provenance

Audit must capture module draft/publish/retire, assignment, completion, assessment, sign-off, qualification grant/revoke/expiry, actor, target Staff, exact ModuleVersion, reason and request/correlation identity.

Qualification provenance must retain the assignment/version/sign-off chain that produced it.

Audit and business mutation must commit atomically for protected commands.

## Policy and configuration implications

F0 training configuration is domain content, not Founder Policy Center `POLICY` by default.

When a module references a Founder policy/SOP, store reference/provenance only. The policy owner remains authoritative for effective rule text and version.

Any future automatic reassignment-on-policy-change or qualification enforcement is a separate policy/configuration decision and is out of F0.

## Team Surface Decision

```yaml
surface: DUAL
primary_device: MOBILE

tos:
  app_family: VIEC
  entry_context: authenticated Staff viewing and completing their assigned internal training
  footer_items: [Lộ trình, Chứng nhận]
  theme: tasks-derived prototype; dedicated visual token may be introduced without changing shell doctrine
  primary_action: continue assigned training
  capture_requirements:
    - exact assigned ModuleVersion
    - progress/assessment state
    - sign-off pending state
    - active qualification truth from Core

bo:
  sidebar_group: Workforce
  subnavigation: [Training]
  primary_layout: FORM

shared:
  permission_context: PLT-ACCESS surface entitlement plus future explicit WFM-TRAIN feature permissions; UI placement is never authority
  cross_domain_links: [WFM-STAFF, PLT-POLICY, PLT-ACCESS]

founder_layout_review: APPROVED
```

The current Founder-approved visual direction is Staff `Skill Passport` on TOS and a focused module/version builder on BO.

## Errors and observability

Core runtime must expose stable caller-facing errors for not-found, invalid lifecycle transition, stale revision, permission denied, assignment/version mismatch, assessment failure state, unauthorized sign-off, replay conflict and dependency unavailable.

Private diagnostics may include internal IDs and stack details but Staff/BO responses must redact secrets and unrelated Staff data.

Every command/read path should propagate a request/correlation ID.

## Required tests

Required before F0 runtime Definition of Done:

- module draft/publish immutability;
- exact-version assignment history;
- Staff-only own-assignment TOS reads;
- BO authorization for authoring/assign/sign-off;
- self-sign denial when supervisory sign-off is required;
- lesson/progress replay idempotency;
- concurrent final-completion convergence;
- assessment threshold behavior;
- qualification single-grant/revoke lifecycle;
- published-new-version does not rewrite history;
- policy reference remains non-authoritative;
- Team host/surface boundary tests for `/training` and `/bo/training`;
- mobile TOS + desktop/mobile BO browser smoke;
- local review route cannot act as authorization.

## Validation commands

Core:

- `npm run features:index`
- `npm run verify:feature-contracts`
- `npm run typecheck`
- `npm run verify:migrations:portable` when persistence is added
- focused WFM-TRAIN tests
- full `npm run verify` before merge readiness

Team:

- `npm run typecheck`
- `npm test`
- `npm run lint`
- `npm run build`
- browser smoke for `/training`, `/bo/training`, `/review/wfm-training`

## Release risk classification

Initial UI-only prototype is Class A/non-production-local evidence because it has no authoritative mutation.

The future Core-backed F0 is expected to be at least Class C because it adds database persistence plus protected Staff/BO mutation and cross-runtime Team/Core journeys. Final release safety profile must be resolved on the exact candidate; current Jira release Job + PAP-185/applicable Directives own release authority.

## Rollout and rollback safety

Current UI prototype is local/review only and carries no production authorization.

For Core-backed rollout: apply additive schema first, deploy backward-compatible Core transport, then Team consumers. Team must tolerate dependency-unavailable during compatibility windows.

Rollback must never delete historical completion/qualification/audit data. A UI rollback may hide the surface while Core records remain intact.

## Implementation stop conditions

Stop rather than invent behavior when:

- WFM-TRAIN feature permissions/surface applicability are not canonically defined for protected runtime wiring;
- qualification semantics require automatic Shift/Schedule/Access enforcement;
- policy/SOP source authority is ambiguous;
- learner Syllabus reuse would be required to continue;
- sign-off actor authority is unresolved;
- persistence design would require rewriting an existing migration;
- TOS/BO placement conflicts with current shell doctrine.

## Definition of Done

F0 is done when:

- canonical Core model/persistence/API exists with replay, concurrency, audit and authorization tests;
- TOS Staff can read and complete assigned training against exact version truth;
- BO Manager can author/publish, assign and sign off through Core authority;
- qualification truth is durable and source-linked;
- Team surfaces use canonical `TosShell` / `BoShell` placement;
- local prototype data is removed from production-backed routes or remains isolated to review-only code;
- full repo validation is green;
- docs/registry/checkpoint evidence matches exact code;
- fresh independent audit has no unresolved P0/P1.

## Independent audit

Before staging/production readiness, require a fresh independent spec ↔ code/migrations ↔ tests audit on exact candidate heads.

Audit must explicitly verify TOS/BO placement, Staff-only vs BO authority, version immutability, qualification != permission, sign-off trust boundary, idempotency/concurrency, audit provenance, and absence of policy/Syllabus/Diary/Shift authority duplication.
