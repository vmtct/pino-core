---
title: BO School Students F2
feature_id: bo-operational-read-plane
feature_code: PLT-BO
document_type: FEATURE_INCREMENT
spec_status: APPROVED
implementation_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved SCHOOL Students manager review on 2026-09-02
parent_spec: docs/features/approved/bo-operational-read-plane.md
surfaces: pino-team-os
---

# BO School Students F2

## Intent

Extend the canonical BO presentation model with a Founder-approved `SCHOOL` responsibility that groups the manager mental model for Student, Subscription and Class operations without transferring business authority into PLT-BO.

F2 first materializes the `Students` workspace. `Subscriptions`, `Classes` and `Schedule` are composition destinations owned by their canonical domain slices and may remain reserved until their own BO increments are integrated.

## Founder-approved doctrine

`SCHOOL` is a navigation/composition responsibility, not a business-domain mega-slice.

- Student identity/lifecycle truth stays with existing Identity/Membership projections.
- Subscription and Service Unit truth stays with `PLT-COMMERCIAL`.
- Class, Enrollment placement and Session truth stays with `PLT-DELIVERY`.
- PLT-BO owns only shell placement, cross-links, presentation hierarchy and manager interaction composition.

## Canonical navigation delta

The F1 responsibility map is amended as follows:

```text
Workspace
  Hôm nay
School
  Students -> /bo/learners
  Subscriptions -> reserved until owner surface integrates
  Classes -> existing PLT-DELIVERY BO routes
  Schedule -> reserved until owner surface integrates
Operations
  Open Studio
Learning
  Programs & Syllabus
  Practice
Workforce
  Staff
  Schedule & Time
Pinoria
  Economy
  Collection
System
  Access
  Policies
  Audit
```

Moving Learners/Delivery presentation under `School` does not change route authority, API ownership, permission keys, validation or audit semantics.

## Students manager workspace

The approved workspace is desktop-first split view with responsive stacking:

- searchable Student directory;
- lifecycle filter: `Đang học`, `Chưa active`, `Tất cả`;
- canonical filter predicates: Đang học means `activeSubscriptions` > 0; Chưa active means `activeSubscriptions` == 0; Tất cả applies no Subscription-count predicate. Student profile status and House Membership remain visible context and do not silently redefine these filters.
- Student identity and House Membership context;
- active Path/Subscription cards with Service Unit balance;
- current Class/Enrollment placement context;
- Guardian summary, limited to the canonical active-guardian predicate: relationship status is `ACTIVE`, `effective_from <= now`, and `effective_until_exclusive` is null or `now < effective_until_exclusive`; F2 must not reinterpret `ENDED` relationships or change Guardian lifecycle semantics;
- read-only owner context plus explicit deep-links to canonical owner surfaces; no embedded write controls.

## Data and KPI rule

Runtime must use canonical private BO reads. The approved local D1 snapshot is UX evidence only and must not ship as runtime data. The existing GET learners read contract may gain bounded descending keyset pagination using immutable canonical StudentId, with limit <= 200 and exclusive beforeStudentId equal to the prior page last ID. Core orders traversal by StudentId DESC; Team rejects cursor non-advancement. Traversal is explicitly eventually consistent rather than snapshot-isolated: Students inserted while traversal is in progress may appear only after refresh. F2 must not claim snapshot-complete directory KPIs from a multi-page traversal. Search, presentation sorting and lifecycle filtering may apply to the rows currently loaded.

Any directory counts shown by F2 must be labeled as counts for the currently loaded rows only. F2 does not own or claim a snapshot-complete total across a live multi-page traversal.

Cross-domain operational conditions such as low Service Unit balance or missing Class placement may be shown for the selected Student from canonical lifecycle data. They must not become new PLT-BO-owned aggregate truth. A future aggregate queue requires a separately governed owner projection.

## Command boundary

F2 Students is read-only. It may deep-link to independently governed owner surfaces for Subscription, Enrollment/Class, or Identity credential operations, but it must not render or invoke those write controls inside the Students workspace. No business command is owned or proxied by PLT-BO F2.

## Access and safety

`authorizeBoShell` remains unchanged. Child APIs keep their existing permission checks. Navigation visibility never grants command authority.

No schema migration, new Core route, D1 mutation, deployment or production release is authorized by this increment. Two bounded read-only Core compatibility changes are authorized for a later runtime packet after this authority is canonical: (1) descending-keyset extension to the existing learner-directory GET solely to prevent silent directory truncation, and (2) lifecycle Guardian/contact filtering by canonical `status = ACTIVE` plus the half-open effective interval. The latter must not alter Guardian command, persistence, or lifecycle mutation semantics. F2 v1 uses the existing endpoint authorization contract and therefore requires effective GLOBAL child read grants; scoped PATH/CENTER/RUNNING_CLASS support is not claimed. Offset pagination and mutable-field ordering are explicitly not canonical for F2 traversal.

## Acceptance criteria

- `SCHOOL` is a canonical BO responsibility with `Students` active.
- Existing learner and delivery routes retain their canonical URLs and authorization boundaries.
- Students runtime contains no hard-coded production learner snapshot.
- Student directory and selected lifecycle use existing private Core-backed BO facades.
- A stable dataset larger than 200 Students can be traversed with bounded descending keyset pages without duplicates; concurrent inserts are refresh-visible rather than snapshot-guaranteed, and a non-advancing page fails visibly.
- Cross-domain context is presented without moving its authority into PLT-BO.
- Desktop and mobile Playwright smoke prove no horizontal overflow and usable split/stack layouts.
- Existing TOS composition remains unchanged.
- Founder layout review: APPROVED on 2026-09-02.

## Subsequent authority note — F4a Companion Feed

F2 itself remains read-only. The later Founder-approved `PLT-BO/F4a` increment is a separate bounded authority that permits only Companion Feed from Student 360 by delegating to canonical Pinoria ownership. This later increment does not retroactively make F2 writable; it supersedes any interpretation that the F2 read-only boundary forbids the independently approved F4a command. `pinoria.companion.feed` is therefore applicable to both TOS and BO, while BO must still enforce surface applicability, `student.profile.view`, Center-scoped Feed authority, and exactly one OPEN Visit at command time.
