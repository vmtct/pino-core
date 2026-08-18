---
title: Pre-Governance Branch Intake Template
spec_status: APPROVED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Governance intake template; not feature implementation authority
---

# Pre-Governance Branch Intake

Use this template before materially reusing a branch that predates Feature Governance v1 or whose implementation authority is ambiguous under the current Core registry.

The completed intake is evidence for reconciliation. It does not by itself approve product behavior or authorize implementation.

## Identification

- Repository:
- Branch:
- Snapshot date:
- Branch head SHA:
- Canonical `main` SHA at intake:
- Linked PR(s):
- Original author/agent if known:
- Original intent:
- Current observed state:

## Entry classification

- Entry class: `PRE_GOVERNANCE_BRANCH`
- Candidate canonical featureId(s):
- Existing registry readiness, if any:
- Current canonical spec authority:
- Is the branch currently used by PINO Local or another review surface?:

## Relationship to current main

- Ahead/behind/diverged:
- Unique commits:
- Unique files/surfaces:
- Is useful behavior already present on current `main`?:
- Is a newer branch a strict descendant/successor?:
- Is an open/closed/merged PR associated with this work?:

## What the branch contains

### Product / UX findings

Describe findings worth preserving even if the code is not reusable.

### Runtime code

List material runtime modules/routes/components.

### Persistence / migrations

List schemas, migrations, backfills, vendor data writes, or state assumptions.

### Authentication / authorization / trust

Describe how the branch authenticates actors, authorizes actions, resolves identity/ownership, and separates public/member/internal/Founder trust zones.

### Tests / validation

List existing tests, smoke checks, or observed validation evidence. Passing historical tests do not imply present readiness.

## Current-doctrine conflict check

Record conflicts or unknowns against current canonical governance.

### F1 — Domain Authority and Canonical Identity

- Status: `ALIGNED | GAP | CONFLICT | UNKNOWN | NOT_APPLICABLE`
- Evidence/notes:

### F2 — Access Control, Actor Context, and Trust Zone

- Status:
- Evidence/notes:

### F3 — Lifecycle and Time

- Status:
- Evidence/notes:

### F4 — Mutation Safety, Idempotency, and Concurrency

- Status:
- Evidence/notes:

### F5 — Audit and Change Provenance

- Status:
- Evidence/notes:

### F6 — Policy, Configuration, and Decision Ownership

- Status:
- Evidence/notes:

### F7 — Errors, Observability, and Operational Failure

- Status:
- Evidence/notes:

## Reuse assessment

### Reusable findings

What product/UX/domain discoveries should move into a canonical spec?

### Reusable code

What code, if any, is safe to port after reconciliation? Reference specific files/functions rather than saying “the branch.”

### Code that must not be reused directly

List stale, unsafe, vendor-coupled, prototype-only, mock, or doctrine-conflicting implementation.

### Canonical gaps before reuse

- Missing/new featureId:
- Spec reconciliation required:
- Founder decisions required:
- ADR required:
- Handoff required:
- Dependency required:
- Migration redesign required:
- Security/access redesign required:

## Disposition

Choose one primary disposition:

- `KEEP_PROTOTYPE` — preserve for product/UX reference only.
- `RECONCILE` — valuable work exists; reconcile spec/F1-F7/handoff before code reuse.
- `REIMPLEMENT` — desired behavior may remain, but current code should not be promoted.
- `SUPERSEDE` — a newer canonical path/branch replaces this work.
- `MERGED_HISTORY` — useful changes are already in main; branch is historical only.
- `TOOLING_ONLY` — non-business local/docs/diagnostic tooling only.

Primary disposition:

## Required next action

State one concrete next action, for example:

- register `featureId` + create PROPOSED spec;
- reconcile existing branch findings into approved spec;
- create a fresh implementation branch from current `main` after handoff is ready;
- retain prototype only;
- close superseded PR;
- no action; merged history.

## No-go instructions

Until the required next action is complete, explicitly state what must NOT happen, such as:

- do not merge the branch;
- do not cherry-pick runtime commits;
- do not run its migration against shared/prod D1;
- do not deploy its Worker/app;
- do not infer authority from branch-local `APPROVED` text;
- do not preserve legacy auth as compatibility without current approval.

## Reviewer conclusion

- Intake completed by:
- Date:
- Founder decision required now?: `YES | NO`
- Safe next work mode: `DISCUSS | SPEC_WORK | PROTOTYPE | IMPLEMENT | AUDIT | RELEASE_PREP`
- Notes:
