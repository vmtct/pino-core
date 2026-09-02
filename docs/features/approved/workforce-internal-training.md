---
title: Workforce Internal Training
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Workforce Staff Learning & Qualification truth
surfaces: pino-core, pino-team-os
related_adrs:
code_modules:
---

# Workforce Internal Training

## Intent

Provide one canonical Workforce capability for assigning, completing, assessing, signing off, and recording internal Staff training without turning Onboarding, Policy Center, or learner Syllabus into an employee LMS.

`WFM-TRAIN` answers:

- what internal training a Staff member is assigned;
- which exact published training version the assignment refers to;
- what progress and assessment state exists;
- whether a required trainer/manager sign-off has occurred;
- which Staff qualification is currently held as a result.

## Canonical boundary

`WFM-TRAIN` owns Staff learning and qualification truth only.

It does not own:

- Staff identity/profile/documents (`WFM-ID`, `WFM-STAFF`);
- Staff registration, approval, Access provisioning, PIN lifecycle (`WFM-ONB`);
- Founder policy definition/effective rule truth (`PLT-POLICY`);
- learner curriculum/syllabus (`PLT-SYLLABUS`);
- Session Attendance, Classroom Diary, Evidence or Learning Owner semantics;
- Shift assignment/timekeeping authority;
- PLT-ACCESS role or permission grants.

Training may reference policy/SOP or operational concepts as learning content, but the referenced domain remains authoritative for the underlying rule.

## F0 domain model

### Training Module

Stable identity for an internal Staff training unit such as `Classroom Diary & Closing`.

### Training Module Version

Immutable published training content/version. Draft editing creates or updates a draft; publication freezes the version used by future assignments.

### Training Assignment

A required or optional assignment of one exact published Module Version to one Staff member, with assignment reason, assigner, optional due date, and lifecycle state.

### Training Progress

Staff-owned progress against the assigned version. F0 supports lesson completion and derived module completion state.

### Assessment Result

Version-bound assessment attempt/result. F0 may support a score threshold but must retain the exact rule applied to the assignment/version.

### Training Sign-off

Explicit Manager/Trainer confirmation where a module requires practical or supervisory approval.

### Staff Qualification

Durable Workforce statement that a Staff member currently holds a named qualification as the result of an accepted training completion/sign-off path.

Qualification is not an Access role and does not itself grant permissions.

## F0 lifecycle

Module:

`DRAFT -> PUBLISHED -> RETIRED`

Assignment:

`ASSIGNED -> IN_PROGRESS -> COMPLETION_PENDING -> COMPLETED`

Where sign-off is required, `COMPLETION_PENDING` remains until the authorized signer acts.

Qualification:

`ACTIVE -> EXPIRED | REVOKED`

F0 may omit expiry UI while preserving a model that does not assume qualifications are permanently valid.

## Rules

- Staff assignment always binds to an exact published Module Version.
- Published Module Versions are immutable.
- Completing a training never mutates Staff Access roles/permissions.
- Training completion never fabricates operational records such as Attendance or Classroom Diary.
- Qualification outcome must be explicit in the Module Version completion rule; no title/name inference.
- Required Manager/Trainer sign-off cannot be self-signed by the learner.
- Progress replay must not duplicate completion, assessment, sign-off, qualification, or audit state.
- Re-publishing a newer module version does not rewrite historical assignments.
- A new required version must be assigned explicitly or through a separately approved reassignment policy.
- Policy/SOP references are references/provenance only; WFM-TRAIN does not copy their authority.

## TOS surface

Primary Staff experience: `Học & Chứng nhận`.

F0 TOS must visualize:

- Skill Passport summary;
- required/in-progress/completed modules;
- module progress and due state;
- lesson/content workflow;
- assessment state;
- sign-off pending state;
- active qualifications.

TOS is Staff-first and mobile-first. It must not expose BO authoring controls.

## BO surface

Primary Manager experience: `Workforce -> Training`.

F0 BO must visualize:

- Training catalog;
- create/edit DRAFT module;
- ordered lesson/content blocks;
- completion rule and optional assessment threshold;
- required sign-off configuration;
- explicit qualification outcome;
- Review & Publish;
- Staff assignment/readiness matrix;
- sign-off queue/history.

BO presentation must not become a second persistence or authorization authority.

## F0 delivery posture

The first Team increment may use local prototype data to freeze UX and interaction structure before Core persistence is implemented.

Prototype data is never production truth and must remain clearly isolated from later Core-backed routes.

## Future consumers

Later Workforce slices may read qualification truth to surface staffing readiness or warnings. Hard enforcement against Shift/Schedule/operational assignment is out of F0 and requires an explicit follow-up contract.

## Non-goals

- generic enterprise LMS;
- learner/student syllabus reuse;
- SCORM/xAPI;
- payroll or performance review;
- automatic role/permission grants;
- automatic shift blocking;
- policy authoring;
- replacing Classroom Diary/SOP domain owners.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity
COMPLETE. WFM-TRAIN owns Staff learning/assessment/sign-off/qualification only; identity, onboarding, policy, learner curriculum, delivery/diary, shift and timekeeping remain separate owners.

### F2. Access Control, Actor Context, and Trust Zone
COMPLETE at product-contract level. TOS learner-of-training context is the authenticated Staff member; BO authoring/sign-off requires explicit feature authorization in addition to BO surface entry. Qualification never grants permission.

### F3. Lifecycle and Time
COMPLETE at requirements level. Module version publication is immutable; assignment and qualification lifecycles are explicit; later versions do not rewrite historical completions.

### F4. Mutation Safety, Idempotency, and Concurrency
COMPLETE at requirements level. Progress, assessment, completion, sign-off and qualification commands require replay safety, stale-edit protection and atomic convergence.

### F5. Audit and Change Provenance
COMPLETE at requirements level. Material changes retain actor, Staff target, exact ModuleVersion, assignment/sign-off provenance, reason and correlation identity.

### F6. Policy, Configuration, and Decision Ownership
COMPLETE. Training content/completion configuration is Workforce domain content. Referenced Founder policies remain PLT-POLICY authority; automatic enforcement/reassignment is explicitly out of F0.

### F7. Errors, Observability, and Operational Failure
COMPLETE at requirements level. Runtime must expose stable failures for authorization, invalid lifecycle, stale revision, assignment/version mismatch, unauthorized sign-off, replay conflict and unavailable dependencies.
