---
title: Specialty Unlock V2 — Catalog and Student Mission Access
document_type: FEATURE_SPEC
feature_id: specialty-unlock-v2
feature_kind: PRODUCT_CAPABILITY
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: PAP-1491 SPEC-UNLOCK Founder visual prototype approved 2026-11-05; bounded domain decisions outstanding
surfaces: pino-core, pino-team-os
related_adrs:
code_modules:
---

# Specialty Unlock V2 — bounded Core contract proposal

**Owning Jira Epic:** [PAP-1491](https://vmtct97.atlassian.net/browse/PAP-1491). **Epic code:** SPEC-UNLOCK. **BE slice:** [PAP-1493](https://vmtct97.atlassian.net/browse/PAP-1493); policy enforcement [PAP-1494](https://vmtct97.atlassian.net/browse/PAP-1494). **UI gate:** approved [PAP-1492](https://vmtct97.atlassian.net/browse/PAP-1492) on i5 with HO/BO/TOS browser QA, 2026-11-05. **Runtime gate:** NOT READY. This proposal is NOT a second approval of the unresolved business policy.

## Intent, known rules, and ownership

HO Founder globally manages a Specialty catalog (name, Path, tags, prerequisite Specialties, ordered Levels, links to canonical MissionDefinitions). BO Manager of an authorized Center permanently unlocks an existing Specialty for an enrolled Student effective from `start_date`. TOS projects all ACTIVE/READY Missions from the real classroom Path for the actual Student and teaching occurrence, including reasoned locked entries and nonselectable details. Core, not the client, is policy authority.

- Existing `specialty_families`, `specialty_modules`, `specialty_prerequisites` and purchase/offer/claim/completion/reward tables are **legacy persisted commercial primitives**, not V2 Student unlocks and not the derived V2 completion truth. No reinterpretation, destructive backfill, reset, dual writer, or silent purchase-as-unlock.
- Global Mission catalog is owned by Mission Epic PAP-1188. Assignment truth is owned by its canonical StudentMissionAssignmentService/PAP-1487; Diary/explicit association by PAP-727; Result truth must be owned by **PAP-1204** (currently To Do). Do not invent an alternative Result writer, or call an Assignment/Diary note an authoritative completed Result.
- Permanent grant is not a Subscription, price, unit, session, expiry, renewal, purchase or attendance fact.
- A Mission linked to more than one Specialty is accessible if **any** linked Specialty has a qualifying effective grant, while its own Mission prerequisites and context/Path checks still apply.
- For a Student and Specialty, computed `COMPLETED` means **every DISTINCT linked Mission across all Specialty Levels** has an authoritative completed StudentMissionResult for the SAME Student. One completed result per distinct Mission suffices, regardless of repeated attempts; duplicates across Levels count once. `0/0` is NOT completed. An unlocked Specialty with `2/3` stays IN_PROGRESS; merely assigned/selected/Diary saved never completes it.
- Granting a dependent Specialty requires **all** prerequisite Specialties in computed COMPLETED state, not merely unlocked. Core rejects direct API bypass. DAG must be acyclic.
- Completion is a **read projection**, not a mutable `isCompleted` column and never a second completion writer. Do not rewrite historical Result/Assignment/Diary audit.

## Proposed bounded client/server contract (FE/BE alignment, not endpoint approval)

All reads and mutations must bind a server-resolved actor; user-supplied Student, Center, Path or localDate cannot authorize themselves. Canonical Core IDs must be preserved.

| Slice | Input/command | Read projection | Server proof |
| --- | --- | --- | --- |
| HO Founder catalog | Specialty draft/name/description, catalog Path ID, tags, Levels, Mission IDs, prerequisite IDs; expectedVersion for updates | definition ID, status, version, ordered Levels, distinct linked Mission IDs, prerequisites; loading/empty/403/409 | Founder global catalog authoring, valid Mission IDs and Path, acyclic prerequisite DAG, atomic audit |
| BO Student unlock | Center + Student + Specialty + effective start_date, idempotencyKey, expectedVersion/CAS where changing | grant ID, effectiveFrom, permanent state, committed version/audit; after save actual Core readback | Manager/Center membership, Student scope, prerequisite completion from PAP-1204 Result source; duplicate/replay/409 |
| Student Specialty progress | Student + Specialty as authenticated resource | `completedDistinctMissionCount`, `totalDistinctMissionCount`, `missingMissionIds`, `completionState`, active grant/effective date independently | authoritative Mission Result read for SAME Student; no fabricated optimistic completion |
| TOS Mission availability | server-validated runningClass, roster Student, localDate/occurrence | ALL ACTIVE/READY Path MissionDefs, `selectable`, structured `lockReasons[]` (multiple), Specialty grant/progress summary as authorized | same policy at actual Assignment Create/Edit and Diary Mission-link writes, never UI-only |

Proposed lock reason families (actual error enum spelling must reconcile with Core before FE/BE runtime implementation): `SPECIALTY_NOT_GRANTED`, `SPECIALTY_NOT_EFFECTIVE`, `SPECIALTY_PREREQUISITE_INCOMPLETE`, `MISSION_PREREQUISITE_INCOMPLETE`, `WRONG_PATH`, `MISSION_INACTIVE`, `STUDENT_OR_OCCURRENCE_NOT_AUTHORIZED`. A locked Mission remains inspectable but Select/save denied. Do not expose unrelated Students/Centers or sensitive internal evidence.

## Platform Foundations Review — preliminary, NOT COMPLETE

### F1. Domain Authority and Canonical Identity

Core owns Specialty V2 definition/grant/eligibility as a bounded capability; Mission Result is canonical in PAP-1204, Assignment in PAP-1487, Diary in PAP-727. Existing Specialty V1 Family/Module/Prerequisite IDs and old commercial tables must be audited for true semantic compatibility before reuse. No duplicate MissionDefinition per Student. Cross-Path mapping is **OPEN**.

### F2. Access Control, Actor Context, and Trust Zone

HO Founder GLOBAL catalog create/update/archive; BO authorized Manager CENTER-scoped Student read/grant; TOS authorized Staff/Teacher assigned Center/class/roster and Student select/read. Actual stable permission keys must be reconciled with current Core registry and PAP-1057; UI buttons are not authorization. Reject unauthenticated actor, non-member Student, wrong Center/role/class, forged Path, stale session, direct API bypass and existence leaks. Historical Result evidence visibility is separately scoped.

### F3. Lifecycle and Time

Catalog states DRAFT/ACTIVE/ARCHIVED with validated references; permanent grant starts at an explicit local date. TOS availability evaluates actual teaching occurrence localDate; avoid using workstation time as authority. Completion reflects authoritative Result evidence; do not conflate grant lifecycle with completion. **OPEN:** allow backdated grants? revoke/void permanent grant? how to handle prior completed Specialty after catalog Mission mapping changes?

### F4. Mutation Safety, Idempotency, and Concurrency

Use existing D1AtomicWriter and consistent audit boundary. Preflight uniqueness of Student+Specialty effective grant, idempotent requests with request fingerprint, CAS expectedVersion for catalog edits, atomic audited grant. Reject cycles and invalid relations. Migration ordinal must be reserved in PAP-1387 **after** approved schema design; no filename guessed in this proposal.

### F5. Audit and Change Provenance

Future catalog create/edit/archive, Level/Mission link updates, prerequisites, and grant issuance must record actor, Center scope where applicable, canonical IDs, before/after versions, effective time, command idempotency and operation outcome. Preserve historical Mission Result and commercial Specialty audit. No new Result audit owner.

### F6. Policy, Configuration, and Decision Ownership

**INVARIANT:** 100% distinct Mission Results, zero-child not complete, read-derived state, ACL, Center/Path and no duplicate writer. **OPERATIONAL_DECISION:** Founder catalog edits and Manager grant, when authorized. **OPEN PRODUCT POLICY:** grant backdate/revocation, cross-Path compatibility, membership changes after past completion (current mapping vs frozen certificate). Must not guess or treat as configurable Policy Center payload without product decision. **DEPLOYMENT_CONFIG:** none added.

### F7. Errors, Observability, and Operational Failure

Stable 400 invalid input, 401 unauthenticated, 403 denied Center/actor/Path, 404 inaccessible record, 409 stale/duplicate/cyclic prerequisite, 503 or fail-closed Result proof unavailable as appropriate to existing Core conventions. No false success on partial D1 failure; readback same canonical ID/version. Redact private Student evidence and show multiple user-readable lock reasons. If PAP-1204 is absent, progress must be truthfully unavailable rather than faked from Diary.

## Acceptance matrix

- 0/0 => not completed; 0/3 and 2/3 => in progress, 3/3 completed; duplicate Mission links across Levels count once.
- Prerequisite Specialty unlocked 2/3 => dependent grant denied; after 3/3 => allowed, assuming other gates.
- Distinct Students same Path: A effective grant selectable, B locked; wrong Center and Staff/Manager roles denied by Core.
- Future start date locked until server-validated teaching localDate; grant is permanent thereafter.
- Multiple linked Specialties: ANY qualifying grant satisfies Specialty gate, while Mission own prerequisites remain required.
- Direct Assignment/Diary-link API bypass rejected; replay/idempotency, stale CAS and audit tested.
- Historical Result/Assignment/Diary and V1 offer/purchase/reward rows remain immutable.
- Real authenticated HO→BO→TOS Staging readback under PAP-1498 after approved BE/FE, exact CI/main/deployed SHA. Prototype HTTP 200 is not E2E evidence.

## External dependencies and bounded Founder decisions

1. **PAP-1204** — authoritative, durable StudentMissionResult write/read is To Do in Mission Epic PAP-1188. No legitimate persistent V2 completion computation until the source exists; do not couple to Diary save or Assignment.
2. **Grant lifetime:** whether a permanent grant can ever be voided, for which reasons, and whether backdated effectiveFrom is permitted; implications for retroactive eligibility.
3. **Path compatibility:** must grant and Specialty Path equal the Student's current effective Path, or is cross-Path grant permitted but Mission eligibility still filtered to current teaching Path?
4. **Published catalog edits:** if Mission membership changes after 3/3 was reached, should progress dynamically recalculate (could return to IN_PROGRESS), or freeze a historical completion certificate (needs versioned rule and preserved as-of semantics)?

**Until resolved:** registry `PROPOSAL_ONLY`, no runtime endpoint, D1 migration, ACL grant, Staging or Production change. UI visual approval remains valid and recorded in PAP-1492.