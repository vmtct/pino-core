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

This plan does **not** authorize runtime implementation by itself. Each implementation slice still needs a current-main handoff, explicit dependencies, migration boundary, tests, and `READY_FOR_IMPLEMENTATION` or `READY_WITH_PREREQUISITES` registry state.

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

**Current canonical handoff: `READY_FOR_IMPLEMENTATION` via `docs/features/approved/member-authentication-runtime-handoff-v2.md`; implementation status is `PARTIAL`.** Handoff v2 supersedes conflicting OTP-factor/provider instructions in v1 while preserving historical OTP/provider persistence and audit.

This remains the first Piner-cluster security foundation because it has no Piner-cluster runtime prerequisite.

The current handoff defines:

- Parent PIN as the canonical runtime login factor;
- PHONE lookup plus exactly six decimal PIN digits without using phone as canonical identity;
- one-time 72-hour temporary PIN issuing only a 15-minute `PIN_CHANGE_REQUIRED` authorization;
- persistent PIN issuing the existing opaque 90-day Parent session;
- Parent→Student authorization through the active Guardian relationship after full Parent authentication;
- five-failure / 15-minute lockout and reset semantics;
- private authorized Staff initial-PIN/reset commands;
- hash-only session lineage and audit redaction;
- provider-free runtime composition;
- preserved historical OTP implementation while default Worker OTP login routes return the retired contract;
- additive migration and local/staging validation only.

`member-authentication-runtime-handoff-v1.md` remains historical handoff evidence where not superseded. It is not authority to restart OTP as the production login factor.

`PARENT_PIN_PEPPER` and the required staging configuration are deployment prerequisites for the v2 staging proof. Production migration, secret installation, deployment and enablement remain separately governed and are not authorized by this plan.

### Phase B — access and physical return

#### B1. `membership-continuity`

Requires TOS Access Control runtime for privileged lifecycle mutations.

Readiness must define canonical Experience/Premium/Pause/end/re-entry entities/effective time, correction provenance, staff command contracts and migration from current Subscription/Trial state, subject to later greenfield supersession where ADR 0029 and its owning runtime handoffs conflict with legacy vocabulary.

#### B2. `member-session-access`

Depends on member-authentication + Membership domain contracts and current Session/Registration/Booking foundations, subject to the greenfield learner/delivery contracts that supersede older access semantics.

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

Where these historical decisions conflict with ADR 0029, `learner-delivery-greenfield-technical-readiness-plan-v1.md` and the owning greenfield feature handoffs are authoritative.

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

Define typed opportunity DTO/actions over the current owning access/Open Studio contracts, status/error mapping, member command integration, filters/pagination and campaign placement composition.

Explore never recalculates access from Membership labels and must keep Open Studio Pass authority distinct from recurring Subscription/Enrollment authority under ADR 0029.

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

ADR 0029 and `learner-delivery-greenfield-technical-readiness-plan-v1.md` additionally require Piner/TOS/BO consumer surfaces to land as learner-delivery **Slice F**, after the owning greenfield runtime contracts required by those surfaces are integrated.

### Slice F0 — first canonical Piner loop

The first production-shaped Piner milestone is deliberately narrower than the complete Piner cluster. It exists to cross the product boundary from architecture/prototype into a real member-facing loop on canonical Core truth.

The required loop is:

`Parent PIN → authorized Household/Student → Piner Home → Journey → canonical next action → Open Studio / recurring class / member content → Home refresh from Core`

F0 keeps all four primary destinations visible, but **does not require full Collection implementation to launch the first canonical loop**. `Thành quả` may render a canonical empty/degraded state until `learner-collection` has an executable owner contract. This is not permission to synthesize Collection data locally.

F0 critical-path prerequisites are therefore:

1. Parent PIN/member session usable in the target non-production integration environment;
2. Guardian-based Parent→Student authorization enforced server-side on every protected read/action;
3. a Path-native Journey read projection sufficient to show current focus/progress;
4. a deterministic Home read model that can select a canonical next action without frontend business inference;
5. an ADR-0029-aligned Explore/action projection over Open Studio, recurring delivery and member-content capabilities;
6. a private authenticated `pino-web → pino-core` member transport, preferably a dedicated Core `WorkerEntrypoint` service binding rather than the current public dev Worker URL;
7. pino-web adapter tests proving sibling isolation, fail-closed degraded states and no fixture/Notion fallback in production.

F0 explicitly does **not** require Piano Practice, Campaign CMS, the complete Collection lifecycle, rewards/companion/world persistence or every future Piner surface before the first canonical loop can be integrated.

The protected member runtime must never use the existing public `pino-core-dev...workers.dev` origin or legacy Notion reads/writes as canonical learner, entitlement, pass, booking, journey or commercial authority. Consumer UI owns no duplicate D1 business ledger.

F0 acceptance requires:

- unauthenticated/expired sessions fail closed;
- an unauthorized Student id is rejected server-side;
- sibling switching replaces all Student-owned projections atomically from the consumer perspective;
- Home next-action state is Core-derived;
- Journey remains Path-native and does not fabricate a cross-program global level;
- OpenStudioPass is not conflated with HouseMembership, Subscription or Enrollment;
- an action followed by refresh changes Home only because Core canonical state changed;
- `Thành quả` empty/degraded presentation contains no synthesized learner outcome;
- no production merge/deploy occurs without a separate Founder gate.

Until an official current-main runtime handoff promotes F0, branch-only Piner UI remains fixture/source-seam evidence only and must stay out of auto-deploying `pino-web` main.

## Parallelism

Technical readiness documents may be produced in parallel, but implementation dependencies remain real.

Safe parallel design lanes:

- Parent PIN authentication v2 is the current member-auth handoff; implementation may continue only from current-main lineage under its local/staging-only authorization and must not revive OTP as the canonical runtime login factor.
- Journey/Collection schema design can proceed while TOS Access Control runtime is being built, but privileged mutation handoff cannot claim executable readiness without its authorization dependency.
- Piner Content/Campaign persistence/read-contract design can proceed in parallel, while Founder mutation implementation waits for Access Control as required.
- Piner visual reconstruction may preserve branch-only presentation evidence, but production runtime merge waits until major typed read contracts are stable and the owning consumer-surface handoff is ready.

## Handoff readiness meanings

Use registry states consistently:

- `APPROVED_NOT_IMPLEMENTATION_READY` — product/foundation contract approved, technical slice not yet executable.
- `READY_WITH_PREREQUISITES` — handoff is technically specified but one or more declared runtime foundations must be integrated first.
- `READY_FOR_IMPLEMENTATION` — implementation agent may execute the bounded handoff from current main/local integration state.

Do not mark a feature `IMPLEMENTED` merely because a legacy branch contains similar code.

## Current authentication handoff target

The current Piner-cluster authentication handoff is:

`member-authentication-runtime-handoff-v2`

It supersedes the conflicting OTP-factor/runtime-provider instructions of v1. The bounded target is Parent PIN credential/session completion and staging proof while preserving Guardian-based Parent→Student authorization and historical OTP/provider state.

The handoff does not authorize production migration, production secret installation, deployment, public enablement, or a Piner frontend merge.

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
9. verify ADR 0029 / greenfield owner contracts for any learner-delivery semantics touched by the slice;
10. no production deploy unless separately authorized.

## Issue #12 completion criterion

Issue #12 governance reconciliation may be considered product-governance complete when:

- all eleven candidate capabilities have an APPROVED current-main-derived contract;
- legacy conflicts/supersessions are documented;
- feature registry points only to current approved/proposed documents;
- a technical-readiness sequence exists;
- no legacy runtime/migration is mistaken for implementation authority.

Technical handoff/implementation work may continue under the individual feature lifecycle after that governance milestone.
