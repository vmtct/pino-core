---
title: Workforce Internal Training F1 — Experience as Code
document_type: FEATURE_INCREMENT_SPEC
feature_id: workforce-internal-training
feature_code: WFM-TRAIN
increment: F1-EXPERIENCE
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
parent_spec: docs/features/approved/workforce-internal-training.md
---

# WFM-TRAIN/F1-EXPERIENCE — Experience as Code

## Decision

F1 standardizes the training lifecycle contract, not the visual/content format of a training.

Canonical principle:

> Training lifecycle is standardized. Training experience is not.

F0 remains the durable authority for Module/ModuleVersion, Assignment, Progress, Assessment,
Sign-off, Qualification and Audit. F1 allows one exact published ModuleVersion to launch a
bespoke Staff experience implemented as code in `pino-team-os`.

F1 explicitly does **not** introduce a generic LMS block builder.

## Why

Internal PINO training is heterogeneous. A safeguarding module may be scenario-driven; a
Classroom Diary module may be an operational walkthrough; a culture module may be narrative;
a reception module may simulate a conversation.

Forcing all of those through one authoring schema would make WFM-TRAIN own a growing content
machine and would couple future experiences to guessed templates.

ChatGPT/dev-assisted creation changes the economics: a bounded custom experience can be
generated, founder-reviewed, tested and registered as code without adding a generic authoring
platform.

## Execution modes

A published ModuleVersion has one execution mode:

- `NATIVE`: the F0 lesson/assessment runner.
- `EXPERIENCE`: a compile-time registered custom TOS experience.

`NATIVE` remains supported for simple training and backward compatibility. F1 does not remove
or reinterpret historical F0 assignments.

## Experience reference

An `EXPERIENCE` ModuleVersion pins an immutable reference:

```ts
type TrainingExperienceRef = {
  contractVersion: "wfm-train-exp/v1";
  experienceKey: string;
  experienceRevision: number;
};
```

Example:

```json
{
  "contractVersion": "wfm-train-exp/v1",
  "experienceKey": "classroom-diary-scenario",
  "experienceRevision": 1
}
```

The ModuleVersion is still the business/content release. `experienceRevision` identifies the
exact shipped implementation artifact. Changing behavior/content requires a new experience
revision and a new ModuleVersion; an existing published ModuleVersion never silently points at
new code.

## Registry ownership and security

`pino-team-os` owns the compile-time Experience Registry because Team renders TOS.

Core stores only the immutable Experience Ref and canonical lifecycle truth.

The registry must:

- resolve only known local code bundled with Team;
- reject unknown keys/revisions with a stable unavailable state;
- never execute JavaScript, URLs, HTML or component names read dynamically from Core;
- retain old revisions while any historical/open assignment may reference them;
- expose metadata for BO preview/select surfaces without becoming content authority.

Remote code loading, `eval`, arbitrary dynamic import paths, and database-authored executable
content are prohibited.

## Experience contract

Every registered experience receives bounded assignment context and lifecycle callbacks. It may
render any mobile-first UI internally.

Required context:

- assignment ID;
- exact ModuleVersion ID/title;
- Experience Ref;
- Staff-facing due/readiness state;
- current canonical progress/assessment/sign-off state.

Standard outbound signals:

- `STARTED`;
- `CHECKPOINT_COMPLETED(checkpointKey)`;
- `ASSESSMENT_SUBMITTED(score, evidence?)`;
- `COMPLETION_REQUESTED`;
- optional `SIGN_OFF_REQUESTED`.

Signals are commands to Core through the existing protected Team facade. They are not trusted
facts by themselves. Core validates actor, assignment, exact version, lifecycle, replay key and
completion/sign-off rules before changing truth.

## Progress boundary

F1 does not persist arbitrary React/UI state in Core.

An experience may keep ephemeral local interaction state. Durable progress is restricted to
bounded canonical signals needed for resume/audit, such as completed checkpoint keys,
assessment attempts and derived assignment status.

Experience-private animation state, current carousel card, local text input and presentation
layout are not Workforce domain truth.

Checkpoint keys are opaque to Core semantics and are interpreted only within the exact pinned
experience revision.

## Training Artifact Submission

Some bespoke experiences may require Staff to submit an artifact such as a practice photo. This is Workforce training evidence, not Classroom Diary/Evidence domain truth.

The experience component never uploads directly to arbitrary storage and never sends raw file bytes to Core. A trusted Team host adapter first stores the artifact in an approved media boundary, then Core records `TrainingArtifactSubmission` provenance bound to Staff, assignment, exact ModuleVersion, submission key and media reference.

Review lifecycle is `WAITING_REVIEW -> PASS | RETRY`. Reviewer actor, feedback, timestamps and the exact submitted artifact remain auditable. `RETRY` does not erase the prior attempt; a new submission creates a new attempt/provenance chain.

When an experience declares artifact review as required, `COMPLETION_REQUESTED` must not be accepted until the required submission has `PASS`. The custom UI may visualize the gate, but Core remains authoritative.

Privacy/consent/retention policy remains with the relevant policy/media owners; WFM-TRAIN does not invent eligibility to photograph a learner merely because a training asks for an image.

## Completion and qualification

A custom experience cannot grant a qualification.

Experience completion can only request a lifecycle transition. F0 completion rules remain
authoritative:

- assessment threshold still applies when configured;
- supervisory sign-off still applies when configured;
- self-sign remains forbidden;
- qualification is granted only by Core after accepted completion/sign-off;
- qualification never grants PLT-ACCESS permissions.

## BO model

BO is a registry/assignment surface, not a generic course editor.

For an EXPERIENCE ModuleVersion BO shows:

- Training identity and business metadata;
- registered experience name/key/revision;
- contract version;
- estimated duration/capabilities from registry metadata;
- `Preview as Staff`;
- publish/version lifecycle;
- assignment/readiness/sign-off/qualification controls.

Creating a new bespoke experience happens through the dev/GPT workflow, not through a
WYSIWYG block builder.

## GPT/dev authoring workflow

1. Founder describes the training goal and desired format in chat.
2. GPT/dev builds a bespoke experience in an isolated Team branch.
3. Experience implements the stable contract and receives a unique key/revision.
4. Founder reviews the exact TOS experience locally.
5. Contract, accessibility, mobile and lifecycle tests pass.
6. Registry entry ships through normal PR/CI.
7. A new Training ModuleVersion pins that exact registered Experience Ref.
8. Manager publishes/assigns it from BO.
9. Staff runs it in TOS; Core remains lifecycle/qualification authority.

No experience is production-assignable merely because GPT generated it.

## Version retention

A registry entry is append-only by `(experienceKey, experienceRevision)` once referenced by a
published ModuleVersion.

Cosmetic bug fixes that can change observable behavior should mint a new revision. Deleting an
old revision requires explicit proof that no active or historical replay requirement depends on it;
F1 defaults to retaining old revisions.

## Preview

`Preview as Staff` must use the same registered component and rendering host as the real TOS
experience, with a non-authoritative preview context.

Preview must never write Staff progress, assessment, sign-off or qualification truth.

## Reference experience

F1 implementation must include at least one bespoke reference experience that cannot be reduced
to the F0 linear lesson runner without losing its intended interaction. The initial proof is a
Classroom Diary scenario experience with decision steps and an operational closing confirmation.

Its purpose is to prove the seam, not to establish a template for future trainings.

## Non-goals

- generic LMS/WYSIWYG authoring;
- fixed TEXT/IMAGE/QUIZ/CHECKLIST schema for all future training;
- SCORM/xAPI;
- arbitrary remote code/plugin execution;
- AI generation inside the production BO;
- Training Path/role bundles;
- automatic assignment by role;
- qualification expiry/recertification automation;
- shift/access hard enforcement;
- student/learner syllabus reuse.

Training Path and automation may follow after this seam is proven.

## Required tests

Core/contract:

- EXPERIENCE ModuleVersion pins exact immutable Experience Ref;
- ref cannot mutate after publish;
- custom events preserve F0 actor/version/idempotency rules;
- completion request cannot bypass assessment/sign-off;
- unknown experience metadata never becomes executable Core input.

Team:

- registry rejects duplicate `(key, revision)`;
- unknown ref fails closed;
- old and current revisions can coexist;
- reference experience emits only standard lifecycle signals;
- preview is non-authoritative;
- mobile TOS host renders a bespoke experience;
- BO preview renders the exact same registered component;
- no dynamic remote-code/eval path exists.

## Exit criterion

F1 is complete when a new custom training can be created as code, registered and reviewed
without changing the Training Runtime; an exact published ModuleVersion can pin it; Staff can run
it on TOS; and all durable progress/assessment/sign-off/qualification truth still converges through
F0 Core authority.

F1 is not complete merely because a custom page can render.
