---
title: Workforce Internal Training F1 Experience Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-internal-training
feature_code: WFM-TRAIN
increment: F1-EXPERIENCE
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/workforce-internal-training.md
increment_spec: docs/features/approved/workforce-internal-training-experience-f1.md
---

# WFM-TRAIN/F1-EXPERIENCE Runtime Handoff v1

## Purpose

Authorize a bounded Experience-as-Code extension to F0 without modifying the F0 audit candidate
or creating a generic employee LMS.

This packet is stacked on F0 and must be reconciled to the merged F0 exact head before its own
merge/audit cycle.

## Deliverables

Core contract packet:

- execution mode `NATIVE | EXPERIENCE`;
- immutable `TrainingExperienceRef`;
- protected experience lifecycle command mapping;
- persistence only for durable ref/checkpoint state required by lifecycle/audit;
- no executable experience content in Core.

Team packet:

- `TrainingExperienceDefinition` SDK contract;
- compile-time Experience Registry;
- shared Staff experience host;
- fail-closed unknown-experience state;
- BO registry metadata + exact Staff preview;
- one bespoke reference experience;
- focused contract/browser tests.

## Trust zones

Core remains the only durable Workforce authority.

TOS custom experience code is a client. Its callbacks are requests, not canonical facts.

BO preview is explicitly non-authoritative and must not reuse Staff mutation credentials to write
training progress.

A registry entry gives renderability only; it does not authorize publishing, assignment,
completion, sign-off or qualification.

## Contract versioning

Initial contract identifier: `wfm-train-exp/v1`.

Breaking callback/context changes require a new contract version. Team may support multiple
contract versions concurrently while historical assignments exist.

Experience identity is `(experienceKey, experienceRevision)`. The pair is immutable after a
published ModuleVersion references it.

## Core persistence posture

Prefer an additive ref attached to ModuleVersion rather than a second content aggregate.

Required durable fields for EXPERIENCE mode:

- execution mode;
- contract version;
- experience key;
- experience revision.

If resume checkpoints are persisted, use an additive assignment-scoped table with uniqueness on
`(assignment_id, checkpoint_key)` and replay-safe audit. Do not store arbitrary JSON UI snapshots
unless a later approved use case proves a canonical need.

For artifact-bearing experiences, add `TrainingArtifactSubmission` and review history only after F0 merge/re-entry. Submission rows bind Staff, assignment, exact ModuleVersion, submission key, media reference, attempt, status, reviewer, feedback and timestamps. Raw media bytes do not belong in D1. `RETRY` preserves the old attempt; a retry creates a new submission attempt.

F0 native lesson rows remain unchanged.

## Protected commands

F1 may add one bounded experience command endpoint or map signals to existing commands. Either
shape must preserve:

- authenticated Staff self-scope;
- exact assignment/version binding;
- idempotency-key replay semantics;
- audit correlation ID;
- lifecycle validation;
- assessment/sign-off rules.

Recommended v1 signal vocabulary:

```ts
type TrainingExperienceSignal =
  | { type: "STARTED" }
  | { type: "CHECKPOINT_COMPLETED"; checkpointKey: string }
  | { type: "ASSESSMENT_SUBMITTED"; score: number }
  | { type: "COMPLETION_REQUESTED" }
  | { type: "SIGN_OFF_REQUESTED" };
```

`SUBMISSION_CREATED` is accepted only after the trusted Team host has stored an allowlisted artifact and obtained a durable media/submission reference. Experience components never send raw files through the signal endpoint.

If a ModuleVersion requires artifact review, Core rejects completion until the required latest accepted submission is `PASS`. Review commands are BO-authorized and cannot be performed by the Staff learner on their own submission.

Do not accept arbitrary event names or executable payloads.

## Team SDK

Recommended contract:

```ts
type TrainingExperienceDefinition = {
  contractVersion: "wfm-train-exp/v1";
  experienceKey: string;
  experienceRevision: number;
  title: string;
  estimatedMinutes: number | null;
  capabilities: readonly string[];
  Component: React.ComponentType<TrainingExperienceProps>;
};
```

`TrainingExperienceProps` carries a bounded context plus callback functions. The component must
not import BO mutation clients or Core credentials directly.

## Registry implementation

Registry is a static map/list imported from explicit local files.

Allowed:

```ts
registerExperience(classroomDiaryScenarioV1)
```

Prohibited:

```ts
import(coreResponse.componentPath)
eval(coreResponse.code)
<script src={coreResponse.url}>
```

Duplicate keys/revisions fail at module initialization or test time.

## Host behavior

TOS assignment launcher:

1. reads canonical assignment projection;
2. if mode NATIVE, uses F0 runner;
3. if mode EXPERIENCE, resolves exact ref;
4. if missing, shows a stable unavailable/retry/support state;
5. passes bounded context and callback adapter to component;
6. refreshes Core projection after accepted signals.

The host owns lifecycle transport. Individual experiences own only presentation and local
interaction.

## BO behavior

BO must not become a generic content builder for EXPERIENCE mode.

The Manager can:

- select/view a registered experience ref;
- preview exact revision as Staff;
- configure F0 completion/sign-off/qualification rules;
- publish ModuleVersion;
- assign and manage resulting lifecycle.

An experience not present in the compile-time registry cannot pass BO publish preflight on Team.

Core still validates domain publication; Team registry presence is a presentation/deployment
preflight, not Core business authority.

## Reference implementation

Build `classroom-diary-scenario@1` as a bespoke mobile experience:

- scenario introduction;
- at least two decision points with contextual feedback;
- closing confirmation/checkpoint;
- completion request;
- no assumption that future experiences use the same steps.

The reference is intentionally hand-built. Do not extract a generic scenario builder in F1.

## Error contract

Stable Team states:

- `EXPERIENCE_NOT_REGISTERED`;
- `EXPERIENCE_CONTRACT_UNSUPPORTED`;
- `EXPERIENCE_PREVIEW_ONLY`;
- Core-propagated authorization/lifecycle/replay failures.

Unknown ref is never silently downgraded to the native runner because that could execute a
different training than the assigned exact version.

## Observability

Correlate every accepted experience signal with assignment ID, ModuleVersion ID, Experience Ref,
actor and request/correlation ID.

Do not log arbitrary experience-private form text by default.

## Rollout

F1 remains stacked until F0 merges.

Safe sequence after reconcile:

1. ship Team registry/host capable of NATIVE fallback and unknown-ref fail-closed behavior;
2. ship additive Core Experience Ref support;
3. register/reference experience code;
4. publish first EXPERIENCE ModuleVersion only after both runtimes are compatible.

No existing NATIVE assignment is migrated automatically.

## Rollback

Removing EXPERIENCE publication/assignment capability may be rolled back while preserving refs
and historical Core state.

Do not delete a registry revision referenced by assigned/published history. UI rollback must keep
a compatible renderer for already assigned Experience Refs or intentionally surface the stable
unavailable state while restoring compatibility.

## Verification

Core:

- feature governance/index;
- typecheck;
- migration portability if schema changes;
- focused immutable-ref/signal tests;
- full verify.

Team:

- typecheck/lint/test/build;
- registry unit tests;
- host contract tests;
- mobile Playwright for reference experience;
- BO exact-preview smoke;
- static scan/test proving no remote executable loader.

## Stop conditions

Stop rather than invent behavior if:

- F0 exact-head semantics change during its independent audit;
- a custom experience needs to grant qualification directly;
- remote executable code is required;
- arbitrary private UI state is proposed as Core truth;
- Team cannot retain an old revision required by an active assignment;
- an experience needs authority owned by Policy, Syllabus, Diary, Shift or Access.

## Audit boundary

F1 gets its own independent audit only after F0 is merged/reconciled and the F1 implementation is
complete. Do not reuse the F0 verdict for F1 and do not mutate the F0 audit candidate to carry F1.
