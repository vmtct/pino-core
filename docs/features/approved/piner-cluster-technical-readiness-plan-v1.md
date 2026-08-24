---
title: Piner Cluster Technical Readiness Plan v1
document_type: TECHNICAL_READINESS_PLAN
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Execution sequencing subordinate to Founder-approved Piner cluster feature contracts
related_issue: 12
---

# Piner Cluster Technical Readiness Plan v1

## Purpose

The product-governance reconciliation of the pre-Governance Piner cluster is complete enough to move into technical readiness.

This plan does **not** authorize runtime implementation by itself. Each implementation slice still needs a current-main handoff, explicit dependencies, migration boundary, tests, and `READY_FOR_CODEX` or `READY_WITH_PREREQUISITES` registry state.

Legacy Piner runtime/prototype branches remain evidence only.

## Approved feature set

The reconciled Piner cluster now consists of these governed capabilities:

1. `piner-member-experience`
2. `member-authentication`
3. `membership-continuity`
4. `piner-home-scene`
5. `learner-journey`
6. `learner-collection`
7. `piano-practice`
8. `member-session-access`
9. `piner-explore`
10. `piner-content-cms`
11. `campaign-content`

All eleven have Founder-approved product/foundation contracts. None is yet implicitly production-implemented by that approval.

## Cross-cutting doctrine

Technical readiness must preserve these boundaries:

- Core owns canonical business truth.
- Piner owns learner/Parent presentation and interaction composition.
- TOS is the privileged operational/Founder control plane, not canonical business authority.
- Parent/member authorization is relationship/resource based; TOS staff authorization uses canonical Permission + Scope + Context.
- Prototype DOM hacks and branch-local mock state never become production architecture.
- D1 migrations are created fresh from current main only after the owning feature handoff authorizes them.
- Existing legacy migration numbers/files are never copied merely because they exist on a pre-Governance branch.
- Historical learner identity/Journey/Collection value survives changes in current access according to owning-domain contracts.

## Readiness sequence

### Phase A — security and actor foundation

#### A1. `member-authentication`

**Current readiness: `READY_FOR_CODEX`** via `docs/features/approved/member-authentication-runtime-handoff-v1.md` once this reconciliation package is merged to canonical `main`.

Target first because it has no Piner-cluster runtime prerequisite.

The ready handoff reconciles current phone+DOB/30-day runtime with approved OTP/90-day target, including:

- provider-neutral OTP abstraction;
- local/test-only deterministic provider adapter;
- challenge lifecycle, rate/attempt protections and privacy-safe errors;
- PINO-owned member session;
- shared-phone fail-closed Parent resolution;
- Parent→Student authorization contract;
- authenticated birth month/year confirmation provenance without DOB-as-auth;
- compatibility with existing legacy session rows/current route during local integration;
- additive migration strategy from current main;
- concurrency/idempotency/security tests.

The approved Zalo ZBS OTP provider remains a **release-configuration prerequisite**, not a blocker to local canonical implementation. Do not remove current phone+DOB behavior until replacement cutover is proven and separately release-audited.

### Phase B — access and physical return

#### B1. `membership-continuity`

Requires TOS Access Control runtime for privileged lifecycle mutations.

Readiness must define canonical Experience/Premium/Pause/end/re-entry entities/effective time, correction provenance, staff command contracts and migration from current Subscription/Trial state.

#### B2. `member-session-access`

Depends on member-authentication + Membership domain contracts and current Session/Registration/Booking foundations.

Readiness must define:

- pending Booking storage/state migration;
- Staff confirm/reject/cancel commands;
- active-Booking guard;
- confirmation-time weekly claim;
- capacity-hold transition;
- age-fit metadata and acknowledgement evidence;
- authenticated-origin other-child Registration provenance;
- exact permissions/audit/error contracts;
- regression compatibility with public Registration/Attendance.

### Phase C — learner-state foundation

#### C1. `learner-journey`

Define fresh current-main learning module/entities around:

- versioned Journey definitions;
- learner Journey/track/progress;
- StudentSessionContext equivalent;
- Achievement/Assessment/EVI boundaries;
- four-clock semantics;
- rolling enrollment;
- idempotent Session/Attendance-derived progress;
- correction/version-migration provenance;
- Path-native adapters/definitions.

Do not import legacy numeric definitions without checking which values are actually settled.

#### C2. `learner-collection`

Depends on Journey/source boundaries and canonical Media.

Define Collection Item/Representation identity, source references, publication/vesting, privacy withdrawal/correction, access projection, curation commands and audit.

### Phase D — learner practice

#### D1. `piano-practice`

Depends on member-authentication, Membership, Journey, Collection boundaries and Media.

Define:

- Practice Resource/Page/Format Definition/version identity;
- `STARTER | JOURNEY | SPECIALTY` mapping;
- current-access projection including Pause/end behavior;
- standardized `176:250 / 8-row` format version;
- Practice Submission identity/idempotency/media upload handoff;
- Founder authoring/publish commands;
- acknowledgement versus Assessment/Journey/Collection separation.

### Phase E — presentation content/control plane

#### E1. `piner-content-cms`

May be readied in parallel once TOS Access Control integration is available for Founder writes.

Define fresh current-main D1 schema, semantic registry sync, draft/version/release lifecycle, placeholder validation, atomic publish/rollback, runtime cache contract and TOS command APIs.

Legacy `0008_piner_content_registry.sql` is evidence only.

#### E2. `campaign-content`

Define Campaign/version/placement identity, Media references, visibility/public projection, active-window time semantics, edit/publish/unpublish transactions, caching and TOS Founder authoring.

Campaign and static Piner copy remain separate systems.

### Phase F — Piner product read/composition layer

#### F1. `piner-home-scene`

Once source contracts exist, define typed Home read model and deterministic resolver using governed priority policy.

Home remains read-oriented and never becomes a business-state store.

#### F2. `piner-explore`

Define typed opportunity DTO/actions over `member-session-access`, status/error mapping, member command integration, filters/pagination and campaign placement composition.

Explore never recalculates access from Membership labels.

#### F3. `piner-member-experience`

Create the production Piner application/runtime handoff last enough that its required Core contracts are stable.

Production reconstruction uses:

- authenticated Household shell;
- one active Student at a time;
- Trang chủ / Hành trình / Thành quả / Khám phá;
- typed Core read models and commands;
- Piner Content helper;
- campaign projection;
- clean components based on frozen UX/product evidence.

No MutationObserver/text-scanning/DOM-rewrite/CSS-hash business behavior is allowed.

## Parallelism

Technical readiness documents may be produced in parallel, but implementation dependencies remain real.

Safe parallel design lanes:

- Member Auth is now handoff-ready for a current-main-derived local implementation branch after reconciliation merges.
- Journey/Collection schema design can proceed while TOS Access Control runtime is being built, but privileged mutation handoff cannot claim executable readiness without its authorization dependency.
- Piner Content/Campaign persistence/read-contract design can proceed in parallel, while Founder mutation implementation waits for Access Control as required.
- Piner visual reconstruction should wait until major typed read contracts are stable to avoid recreating prototype coupling.

## Handoff readiness meanings

Use registry states consistently:

- `APPROVED_NOT_HANDOFF_READY` — product/foundation contract approved, technical slice not yet executable.
- `READY_WITH_PREREQUISITES` — handoff is technically specified but one or more declared runtime foundations must be integrated first.
- `READY_FOR_CODEX` — implementation agent may execute the bounded handoff from current main/local integration state.

Do not mark a feature `IMPLEMENTED` merely because a legacy branch contains similar code.

## First handoff target

The first Piner-cluster handoff is now:

`member-authentication-runtime-handoff-v1`

It is foundational, has no Piner-cluster runtime dependency, and resolves an explicit current-main mismatch (phone+DOB + 30-day session versus OTP + 90-day PINO session).

The handoff preserves current compatibility until tested cutover, keeps the OTP vendor replaceable, and does not authorize production deployment.

## Verification gate before any Piner runtime merge

Before merging an implementation slice:

1. regenerate feature index;
2. run feature-contract verification;
3. run repository type/lint/test/verify commands;
4. apply migrations to a fresh local D1 and an upgrade-path local D1 where applicable;
5. verify Access Control dependency state for privileged commands;
6. verify current Registration/Booking/Auth regressions relevant to the slice;
7. confirm no prototype-only runtime pattern entered production modules;
8. inspect git diff for unrelated legacy branch imports;
9. no production deploy unless separately authorized.

## Issue #12 completion criterion

Issue #12 governance reconciliation may be considered product-governance complete when:

- all eleven candidate capabilities have an APPROVED current-main-derived contract;
- legacy conflicts/supersessions are documented;
- feature registry points only to current approved/proposed documents;
- a technical-readiness sequence exists;
- no legacy runtime/migration is mistaken for implementation authority.

Technical handoff/implementation work may continue under the individual feature lifecycle after that governance milestone.
