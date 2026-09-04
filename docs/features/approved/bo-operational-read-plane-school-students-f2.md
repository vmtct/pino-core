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
- Guardian summary;
- bounded existing commands delegated to canonical facades.

## Data and KPI rule

Runtime must use canonical private BO reads. The approved local D1 snapshot is UX evidence only and must not ship as runtime data. The existing `GET learners` read contract may gain bounded descending keyset pagination using immutable canonical `StudentId` plus one traversal fence: Team captures one ISO `createdBefore` immediately before page 1 and reuses it unchanged; Core returns only profiles with `created_at < createdBefore`, orders `StudentId DESC`, and each next page supplies exclusive `beforeStudentId` equal to the prior page's last ID with `limit <= 200`. Full-directory traversal must use an empty server query and apply search/sort/filter locally after traversal. Inserts created at or after the fence cannot enter later pages, and mutable status/display-name changes cannot reorder page membership. Team must reject a non-advancing cursor and continue until a short page. Full-directory KPIs may be derived only after one such traversal completes; this guarantee does not claim a historical point-in-time view of rows explicitly removed during traversal.

Student-level directory KPIs may use fields already present in the canonical learner directory projection, such as total profiles, active learners, House Member count and learners without an active Subscription.

Cross-domain operational conditions such as low Service Unit balance or missing Class placement may be shown for the selected Student from canonical lifecycle data. They must not become new PLT-BO-owned aggregate truth. A future aggregate queue requires a separately governed owner projection.

## Command boundary

F2 may compose only commands already exposed by canonical BO facades. It must not synthesize multi-step business transactions in the browser.

Examples:

- create/renew/cancel Subscription delegates to the commercial owner;
- place/end/transfer Enrollment delegates to the delivery/commercial owner contract;
- Parent PIN reset delegates to Identity credential authority;
- unsupported commands remain disabled/reserved.

## Access and safety

`authorizeBoShell` remains unchanged. Child APIs keep their existing permission checks. Navigation visibility never grants command authority.

No schema migration, new Core route, D1 mutation, deployment or production release is authorized by this increment. A bounded descending-keyset extension to the existing learner-directory GET is authorized solely to prevent silent directory truncation; offset pagination and mutable-field ordering are explicitly not canonical for F2 traversal.

## Acceptance criteria

- `SCHOOL` is a canonical BO responsibility with `Students` active.
- Existing learner and delivery routes retain their canonical URLs and authorization boundaries.
- Students runtime contains no hard-coded production learner snapshot.
- Student directory and selected lifecycle use existing private Core-backed BO facades.
- A directory larger than 200 Students is assembled from bounded pages without silent truncation; a non-advancing page fails visibly.
- Cross-domain context is presented without moving its authority into PLT-BO.
- Desktop and mobile Playwright smoke prove no horizontal overflow and usable split/stack layouts.
- Existing TOS composition remains unchanged.
- Founder layout review: APPROVED on 2026-09-02.
