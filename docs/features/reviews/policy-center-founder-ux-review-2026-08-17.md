---
title: Policy Center Founder UX Review
review_status: ACCEPTED
date: 2026-08-17
canonical_feature: docs/features/approved/policy-center.md
prototype_repo: pino-team-os
prototype_branch: feat/policy-center-prototype-v1
prototype_pr: vmtct/pino-team-os#28
---

# Policy Center Founder UX Review — 2026-08-17

Founder reviewed the local TOS Policy Center prototype and accepted the UI/UX checkpoint.

Accepted review surface:

```text
/founder/policies
  -> Workforce
  -> Current | Upcoming | History
  -> Evening Assistant Shift
  -> policy version stream
  -> Create next version
  -> live Change Review
  -> Impact Preview
```

Accepted UX semantics:

- Policy Center is a Founder control plane, not a generic settings/rules editor.
- Current, Upcoming, and History are understandable as distinct operating-time views.
- One logical policy is understood as a version stream rather than mutable current state.
- Active/historical versions are not edited in place.
- A future Scheduled version may exist before a later Draft version.
- `Create next version` is the preferred mutation mental model.
- Founder-facing editing is domain-specific and human-readable, not raw JSON.
- Change comparison and Impact Preview are useful before scheduling/publishing a policy change.

The reviewed mock stream was coherent as:

```text
v2 SUPERSEDED
  -> v3 ACTIVE
  -> v4 SCHEDULED
  -> v5 DRAFT
```

This acceptance closes the Founder UX checkpoint. It does not approve a concrete D1 schema/API implementation by itself.

Next technical authority candidate:

- `../proposals/policy-center-runtime-contract-v1.md`

Runtime implementation remains `NOT_STARTED` until that technical contract passes its readiness gate.
