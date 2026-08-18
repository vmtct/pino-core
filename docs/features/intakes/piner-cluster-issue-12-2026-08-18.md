---
title: Piner Cluster Pre-Governance Intake — Issue #12
spec_status: CURRENT
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Governance reconciliation evidence only; not feature implementation authority
surfaces: piner, pino-core, pino-team-os, pino-web
related_adrs: 0007, 0016-policy-center-domain-owned-policy-governance, 0017-policy-center-effective-time-and-d1-write-boundary, 0018-center-identity-and-local-time
code_modules:
---

# Piner Cluster Pre-Governance Intake — Issue #12

## Purpose

This intake begins the focused reconciliation required by GitHub issue #12 for the pre-Governance-v1 Piner workstream.

The Piner branches are **evidence, not authority**. Branch-local files marked `APPROVED` remain historical/product evidence until their intended behavior is split into current-main featureIds, reviewed through F1-F7, approved where appropriate, and given a current technical handoff before canonical implementation.

This document records the first-pass capability map, doctrine conflicts/gaps, reusable findings, and per-slice disposition. It does **not** authorize branch merge, cherry-pick, migration execution, deployment, or runtime reuse.

## Identification

### Core branch

- Repository: `vmtct/pino-core`
- Branch: `feat/piner-content-cms`
- Entry class: `PRE_GOVERNANCE_BRANCH`
- Observed branch head during reconciliation: `9334d2ef2fdb556379f7cdfbd92c677ecaffd6c7`
- Canonical `main` at reconciliation start: `f799802a28290d6d6790a2868905eeeb6f3a15fa`
- Relationship to current main: diverged; current compare reports 129 commits ahead and 3 behind.
- Material branch-only content includes Piner feature docs/ADRs, migration `0008_piner_content_registry.sql`, Content module/runtime routes/repository, Founder transport changes, and tests.

### Team OS branch

- Repository: `vmtct/pino-team-os`
- Branch: `feat/piner-content-cms`
- Entry class: `PRE_GOVERNANCE_BRANCH`
- Observed branch head during reconciliation: `a9f9c09f94e20f952bada3e6d2a8273bf5b923cd`
- Canonical Team OS `main` at issue intake: `29dfc6757fa2166d5ae351964470740b5e47a656`
- Relationship to current main: diverged; current compare reports 140 commits ahead and 1 behind.
- Material branch-only content includes the Piner prototype lineage V1-V23, freeze/polish layers, Practice immersive prototype, and Founder Piner Content workspace.
- `feat/piner-member-space-prototype` is the predecessor/reference branch; the content branch is its successor and should be the single legacy Piner evidence branch considered during reconciliation.

## Current-main governance authority

Reconciliation is governed by current `main`, especially:

- `AGENTS.md`
- `docs/system-context.md`
- `docs/architecture.md`
- `docs/platform-foundations.md`
- `docs/feature-governance.md`
- `docs/founder-delivery-entry-contract.md`
- `docs/access-control-doctrine.md`
- `docs/features/feature-registry.json`
- `docs/features/approved/tos-access-control.md`
- `docs/features/approved/policy-center.md`
- `docs/features/current/identity-trial.md`
- `docs/features/current/membership-access-booking.md`
- `docs/features/current/open-studio.md`
- `docs/features/current/registration-attendance.md`
- `docs/features/current/running-classes.md`
- `docs/features/current/session-management.md`
- `docs/features/current/syllabus.md`

Branch-local `APPROVED` labels do not override these current governance contracts.

## Stable capability map for reconciliation

The legacy branch bundled product UX, domain behavior, policy, content management, and runtime architecture together. Reconciliation splits that bundle into the following **candidate canonical featureIds**. These IDs are the intended stable keys for subsequent proposal/registry work; they do not become implementation-ready merely by appearing here.

| Candidate featureId | Intended boundary | Main branch evidence consumed | Legacy Piner evidence to reconcile | Initial disposition |
|---|---|---|---|---|
| `piner-member-experience` | Piner shell, one-Student-at-a-time IA, Home/Journey/Thành quả/Khám Phá navigation, Parent-legible presentation | current identity/membership/open-studio read models | `piner-member-space.md`, `piner-ui-language-and-journey-context.md`, V16-V23 UI | `RECONCILE+SALVAGE` product/UX; no legacy runtime reuse |
| `member-authentication` | Parent/member authentication, PINO member session, Parent→Student ownership resolution, active Student context | `identity-trial-current`, current identity architecture, trust doctrine | `piner-authentication.md`, branch ADR 0014 | `RECONCILE+SALVAGE`; runtime must be designed from current main |
| `membership-continuity` | Trial/Premium end/re-entry provenance without changing Student/Journey ownership identity | `membership-access-booking-current`, ADR 0007 | `piner-membership-lifecycle.md`, `piner-membership-lifecycle-provenance.md` | `RECONCILE+SALVAGE`; canonical lifecycle ownership must be resolved |
| `piner-home-scene` | Deterministic learner-facing Home read model and prioritization | current Session/Booking/Membership projections | `piner-home-state-engine.md` and prototype Home | `RECONCILE+SALVAGE`; policy portion requires current F6 treatment |
| `learner-journey` | Canonical learner progress topology/history and Path-native projections | current Syllabus/Session/Attendance evidence only; no canonical Journey feature yet | `piner-journey-architecture.md`, `piner-journey-surface-semantics.md`, Journey prototype | `RECONCILE`; preserve product model, re-design runtime/domain from current main |
| `learner-collection` | Durable learner-facing outcomes/representations distinct from raw Evidence and current access | current Media + Registration/Attendance evidence; no canonical Collection feature yet | `piner-collection-access.md`, Collection prototype | `RECONCILE`; UX/retention findings salvageable, canonical entities unresolved |
| `piano-practice` | Shared Piano Practice Resource/player, family access, submission/evidence candidate flow | current Media/Syllabus only; no canonical Practice feature yet | `piner-practice-resources.md`, `piner-practice-family-access.md`, Practice Viewer prototype | `RECONCILE`; player UX `KEEP_PROTOTYPE`, runtime `REIMPLEMENT` after spec |
| `piner-explore` | Authenticated member Explore presentation/read model and learner/Parent interaction composition | `open-studio-current`, `membership-access-booking-current`, `session-management-current` | `piner-explore-session-types.md`, `piner-open-studio-request-flow.md`, Explore V9-V23 | `RECONCILE+SALVAGE` UX; must not own Booking/Registration/access invariants |
| `member-session-access` | Canonical access offers/session family, age-fit evidence, current-Student Booking vs other-participant Registration | current Open Studio/Booking/Registration features | runtime rules embedded in `piner-explore-session-types.md` and branch ADR 0015 | `RECONCILE`; likely fresh implementation feature, not a Piner UI rule |
| `piner-content-cms` | Versioned learner/Parent product copy with draft/publish/rollback and runtime read bundle | current Core modular/persistence/audit contracts + current TOS Access doctrine | `piner-content-cms.md`, branch ADR `0016-piner-content-core-d1`, migration/runtime, Founder editor | `RECONCILE+SALVAGE`; do not reuse migration/runtime wholesale |
| `campaign-content` | Shared published campaign content for Piner and public web | current system context/CMS transition rules | `piner-explore-campaigns.md` | `RECONCILE`; separate from static Piner copy and from entitlement/pricing policy |

### Branch-local docs that should not remain standalone future authority

- `piner-ui-language-and-journey-context.md` should become presentation evidence/supplement under `piner-member-experience` and `piner-content-cms`, not a separate runtime feature.
- `piner-journey-surface-semantics.md` should become a supplement to `learner-journey`.
- `piner-practice-family-access.md` should become a supplement/policy section of `piano-practice` after F6 reconciliation.
- `piner-open-studio-request-flow.md` should not survive as an independent canonical `Request` feature. Its useful UX/Booking findings split between `piner-explore` and `member-session-access`.
- `piner-membership-lifecycle-provenance.md` should feed `membership-continuity` rather than create another parallel membership state machine.

## Cross-cutting legacy mismatches found in first pass

### 1. Branch-local authority is stale by governance definition

Every Piner spec in the legacy Core branch says `APPROVED`, but none is registered in current-main `feature-registry.json`, none has a Standard-v1 F1-F7 review, and none has a current registered `READY_FOR_CODEX` handoff.

Disposition: all branch-local approval labels are evidence only until reconciled.

### 2. Piner Content Founder authorization conflicts with current Access doctrine

The legacy Team OS Founder facade authenticates Cloudflare Access and then authorizes by configured `FOUNDER_EMAIL`. Current Access doctrine explicitly says authentication is not authorization, email allowlists are not business authorization, protected TOS operations must authorize through canonical User/permission/scope/context, and UI visibility is never sufficient.

Impact:

- Founder Piner Content writes cannot be promoted with the legacy email-allowlist authorization path.
- Reconciled Content CMS must define stable permission key(s), scope, explicit deny cases, and server enforcement under `tos-access-control`.
- Until canonical Access runtime exists, Content CMS technical readiness is blocked or must use an explicitly governed bootstrap prerequisite rather than preserving the legacy bypass.

### 3. Founder-configurable Home priority is an F6 policy gap

The legacy Home State Engine defines `physicalTouchpointPromotionWindow = 4 hours` as Founder-configurable. Under current F6 doctrine this is not merely a UI constant: if Founder can intentionally change it over time, it must be classified as `POLICY`, owned/validated by the relevant domain, version/effective-time behavior must be defined, and Founder mutation must use canonical Access/Audit.

The 4-hour value remains useful product evidence. Its old storage/config approach is not approved.

### 4. Journey document mixes invariants, curriculum definitions, business policy, and operational evidence

The legacy Journey architecture contains strong reusable product distinctions (four clocks; Evidence vs Assessment vs Achievement vs Artifact; Path-native progression) but also declares many Founder-configurable definitions and numeric baselines without a current Policy/Configuration classification.

Reconciliation must classify each item:

- architecture/domain invariant;
- versioned curriculum/content definition;
- Founder business `POLICY`;
- staff `OPERATIONAL_DECISION`;
- presentation metadata.

Not every curriculum definition should be forced into Policy Center. The owning Journey/Catalog/Assessment domains must define semantics first.

### 5. Explore product spec contains unresolved canonical runtime architecture

`piner-explore-session-types.md` explicitly states that final Core schema/lifecycle for guest/sibling Registration remains unresolved before production implementation. It also embeds Trial/Paid/Expired access rules, age-warning evidence, weekly Booking constraints, capacity behavior, and session-family semantics.

These are not safe frontend rules. Reconciliation therefore separates `piner-explore` UX from `member-session-access` canonical behavior.

### 6. Booking/Request terminology evolved inside the legacy branch

The older `piner-open-studio-request-flow.md` correctly moved the current Student flow away from a separate durable Request into `Booking(PENDING)`, while later Explore work introduced a durable Registration only when the participant is not the authorized current Student.

Useful product distinction:

`Eligibility != Booking != Confirmation != Attendance`, and participant identity matters.

However, this overlaps current reconstructed Booking/Registration behavior and branch ADR 0015. It must be re-derived against current main rather than copied.

### 7. Practice access has explicit internal supersession and must not be flattened

`piner-practice-family-access.md` supersedes the older expired-Trial `Page 1 retained` rule in `piner-practice-resources.md` and `piner-membership-lifecycle-provenance.md`.

The latest legacy product evidence is therefore:

- Starter/Khởi Hành remains open without active Premium, with left-hand guidance gated;
- previously real Journey/Specialty resources may remain visible but locked after access ends;
- never-Premium learners do not receive fabricated Premium history.

Reconciliation must preserve the supersession history and must not accidentally revive the older Page-1 rule.

### 8. Learner-facing vocabulary drifted after the older language spec

The old language spec still recommends `Dùng thử Premium`, `Đã hết hạn`, and related Trial/Expired copy. Later Founder-approved prototype work changed family-facing vocabulary to `Trải nghiệm`, `Trải nghiệm đã kết thúc`, and `Premium đã kết thúc`, and the branch Piner Content CMS seed reflects that later baseline.

Therefore `piner-ui-language-and-journey-context.md` is stale evidence on this point. Canonical reconciliation must use the latest Founder decision and keep internal enums separate from learner-facing copy.

### 9. Branch ADR number collision

Legacy branch ADR `0016-piner-content-core-d1.md` collides with canonical main ADR `0016-policy-center-domain-owned-policy-governance.md`.

It cannot be copied under ADR number 0016. If the content-storage decision survives reconciliation, write a fresh ADR using the next available canonical number after review.

### 10. Migration `0008` is evidence, not an executable migration

Main currently ends at migration `0007`, so the numeric slot itself is not the problem. The problem is authority and design review: the branch migration was authored before current Feature Governance, Access Control, Policy, mutation, and current-main contract review.

Do not run/cherry-pick it. Reconciled `piner-content-cms` must first complete F1-F7 and a technical handoff; only then may a fresh current-main migration be authored, even if it eventually uses number `0008`.

## Preliminary F1-F7 review by slice

Legend: `ALIGNED`, `GAP`, `CONFLICT`, `UNKNOWN`, `NOT_APPLICABLE`.

| FeatureId | F1 Authority/Identity | F2 Access/Trust | F3 Lifecycle/Time | F4 Mutation safety | F5 Audit | F6 Policy/config | F7 Errors/ops |
|---|---|---|---|---|---|---|---|
| `piner-member-experience` | `ALIGNED` as projection concept; canonical dependencies unresolved | `GAP` member ownership contract depends on `member-authentication` | `GAP` presentation states must map to canonical lifecycle | `NOT_APPLICABLE` for pure presentation; writes delegated | `NOT_APPLICABLE` for pure presentation | `GAP` language/copy versus CMS boundary | `GAP` degraded/read-model failure UX |
| `member-authentication` | `GAP` Parent/session/Birth Profile canonical model needs current-main review | `GAP` full member trust contract not current-governed | `GAP` session expiry/revocation/recovery | `GAP` OTP replay/rate-limit/profile update idempotency/concurrency | `GAP` auth/profile conflict event taxonomy | `GAP` 90-day session, OTP thresholds/geography classifications | `GAP` stable auth errors/provider failure/redaction |
| `membership-continuity` | `GAP` provenance must map to canonical membership entities | `GAP` member read ownership and TOS mutation permissions | `GAP` ended/re-enrolled state transitions/effective time | `GAP` transition/idempotency rules belong to membership | `GAP` entitlement/provenance changes | `GAP` Trial/access rules may include policy | `GAP` stable lifecycle failure outcomes |
| `piner-home-scene` | `ALIGNED` if read-only projection | `GAP` only authorized Student context may resolve Home | `GAP` time/freshness/imminence semantics | `NOT_APPLICABLE` if resolver is read-only | `NOT_APPLICABLE` unless policy writes included | `GAP` 4-hour Founder policy must follow current F6 | `GAP` partial dependency/read-model failure behavior |
| `learner-journey` | `GAP` new canonical entities/modules not yet governed | `GAP` learner ownership + staff assessment/progress mutation permissions | `GAP` four clocks are strong evidence but transitions/versioning need contract | `GAP` progress/evidence/achievement concurrency and idempotency | `GAP` material assessment/achievement/config changes | `GAP` definitions vs policy vs operational decisions not fully classified | `GAP` stable progress/assessment errors and operational diagnostics |
| `learner-collection` | `GAP` Collection Item/Representation canonical ownership unresolved | `GAP` learner privacy plus curation/publish permissions | `GAP` vesting/retention/visibility lifecycle | `GAP` curation/publish deduplication and media ownership | `GAP` curation/visibility material changes | `GAP` access/retention policy classification | `GAP` media dependency/privacy/error behavior |
| `piano-practice` | `GAP` resource/page/submission canonical entities unresolved | `GAP` learner resource ownership, mic/upload, Founder authoring access | `GAP` resource version/unlock/submission lifecycle | `GAP` upload/submission idempotency and duplicate effects | `GAP` publish/submission/acknowledgement events | `GAP` access-family and left-hand entitlement policy vs invariant | `GAP` upload/audio/provider failures and sensitive media logs |
| `piner-explore` | `ALIGNED` only as projection; must not own canonical Booking/access | `GAP` member ownership and other-child registration trust | `GAP` session/booking states delegated to canonical domains | `NOT_APPLICABLE` for projection; mutations delegated | `NOT_APPLICABLE` for projection | `GAP` display/access copy separated from policy | `GAP` canonical denial/error presentation |
| `member-session-access` | `GAP` new/changed session/access/participant entities must be explicit | `GAP` member Parent ownership, other-child participant path, Staff confirmation | `GAP` Booking/Registration/age-ack/access decision lifecycles | `GAP` capacity, weekly claim, active-booking uniqueness, retries | `GAP` access-decision and age-ack provenance | `GAP` Trial/Paid/Explore access choices must be classified as policy/invariant | `GAP` stable eligibility/capacity/conflict errors |
| `piner-content-cms` | `PARTIAL/GAP` semantic keys/versions are coherent but current owner boundary needs approval | `CONFLICT` legacy Founder email allowlist bypasses canonical Access authorization | `GAP` draft/published/rollback/effective semantics need current contract | `GAP` concurrent draft edits, stale publish, release-number race/idempotency | `PARTIAL/GAP` branch emits audit but Access actor model is stale | `GAP` copy is content, not generic Policy; clarify boundary with Policy Center | `GAP` public fallback/DB failure/cache/stale behavior |
| `campaign-content` | `GAP` shared content identity/module boundary unresolved | `GAP` Founder authoring and public/member exposure | `GAP` publication/display window semantics | `GAP` publish/order concurrency and stale edits | `GAP` publish/unpublish/reorder provenance | `GAP` distinguish content placement from entitlement/pricing policy | `GAP` media/dependency/read fallback behavior |

## Product / UX findings worth preserving

The following findings are strong candidates for canonical specs even if the legacy code is discarded:

- Parent owns account/session; Student owns learner experience; only one active Student context is rendered at a time.
- Primary Piner IA is `Trang chủ`, `Hành trình`, `Thành quả`, `Khám Phá`; Continue is contextual, not a fifth tab.
- Home is a next-meaningful-action surface, not a dashboard.
- One canonical learner state may have Path-native projections; do not flatten all Paths into one global level.
- Enrollment Cycle, Learning Block, Attended-Session Counter, and Term are distinct clocks.
- Evidence, Assessment, Achievement, Artifact, and Journey Progress are distinct concepts.
- `Access expires. Achievement does not.` is a product continuity doctrine to reconcile into the owning canonical domains.
- Collection groups learner outcomes rather than Free/Premium lanes; raw Evidence is not automatically learner-facing Collection.
- Practice submission is Evidence candidate only; it does not auto-level or auto-curate Collection.
- Piano Practice uses one shared player/resource family and the frozen phrase-first landscape UX is valuable prototype evidence.
- Explore must distinguish Eligibility, Booking, Confirmation, Registration/participant identity, and Attendance.
- Never-Premium and former-Premium history are not the same projection.
- Internal/domain enums may remain technical while family-facing copy uses natural Vietnamese.
- Latest approved vocabulary evidence is `Khám Phá`, `Trải nghiệm`, `Trải nghiệm đã kết thúc`, `Premium`, `Premium đã kết thúc`.

## Runtime/code reuse assessment

### Safe to preserve as prototype/reference

- `pino-team-os/app/piner-prototype/**` as Founder/product UI evidence only.
- Piner visual hierarchy, navigation, Journey projections, Practice Viewer interaction, Explore card patterns, household switcher, and lifecycle review scenarios.
- Mock fixtures as examples of states to cover in future acceptance tests, not as domain schema.

Primary disposition for prototype lineage: `KEEP_PROTOTYPE`.

### Potentially salvageable after governance reconciliation

- Pure presentation CSS/components that do not encode canonical behavior may be selectively recreated or ported after the corresponding feature spec is approved.
- Semantic copy-key inventory from the Content branch is useful as content inventory evidence.
- Content release/draft/rollback model is useful technical design evidence.
- Existing Piner branch tests may be mined for scenarios, but historical passing tests are not current validation authority.

### Must not be reused directly

- `migrations/0008_piner_content_registry.sql` before a fresh current-main technical design/handoff.
- Branch Content runtime/repository/Founder write path before F1-F7 and current Access integration.
- Team OS Founder email-allowlist authorization as a permanent protected write mechanism.
- Prototype MutationObserver/text scanning/portal/hash-selector logic as production architecture.
- Prototype state enums/fixtures as canonical membership, Booking, Journey, Collection, or Practice schema.
- Branch-local `APPROVED` metadata as authority.
- Branch ADR number `0016-piner-content-core-d1.md` as-is.

## Slice dispositions

| Slice | Disposition | Why |
|---|---|---|
| TOS Piner prototype lineage | `KEEP_PROTOTYPE` | High-value UX evidence; intentionally mock/DOM-patched and not production architecture. |
| Piner shell/IA/language | `RECONCILE+SALVAGE` | Strong product findings; mostly presentation, must bind to current member/auth/domain contracts. |
| Member authentication | `RECONCILE` then fresh implementation | Strong trust intent, but no Standard-v1 F1-F7 or current handoff. |
| Membership continuity/provenance | `RECONCILE` | Valuable semantics overlap current membership; must not create competing lifecycle truth. |
| Home resolver | `RECONCILE` | Product priority model useful; Founder-configurable thresholds require current Policy treatment. |
| Journey domain | `REIMPLEMENT` after reconciliation | Valuable product model but substantial new canonical domain/persistence semantics are ungoverned. |
| Collection domain | `REIMPLEMENT` after reconciliation | No current canonical Collection model; curation/access/history need explicit contracts. |
| Practice runtime | `REIMPLEMENT` after reconciliation | Prototype player can survive as reference; resource/access/submission runtime needs canonical design. |
| Explore UI | `RECONCILE+SALVAGE` | UI evidence useful; business rules must remain in Core domains. |
| Session access/guest participant runtime | `REIMPLEMENT` after reconciliation | Branch explicitly leaves schema/lifecycle unresolved and overlaps existing Booking/Registration domains. |
| Piner Content CMS runtime | `RECONCILE+SALVAGE`, then fresh current-main implementation | Data/release design useful; legacy Access boundary and migration authority block direct reuse. |
| Campaign CMS | `RECONCILE` | Useful shared content concept; needs distinct content lifecycle, Access/Audit and media contracts. |

## Canonical gaps before any runtime reuse

1. Register each accepted candidate featureId with a `PROPOSED` current-main spec rather than importing branch-local approved docs.
2. Decide which current reconstructed domains become dependencies versus which require their own governed successor feature before Piner runtime can depend on them.
3. Complete F1-F7 for every material slice.
4. For protected TOS operations, define canonical permissions/scopes/context and require the `tos-access-control` runtime prerequisite.
5. For Founder-configurable business policy, classify and integrate through owning-domain Policy contracts/Policy Center rather than application constants.
6. Resolve member authentication/session/ownership contract before authenticated Piner read/write APIs.
7. Resolve Journey/Collection/Practice canonical entity boundaries before migrations.
8. Resolve member-session access/age-fit/other-child Registration and capacity semantics before Explore mutation implementation.
9. Reconcile final Piner vocabulary/content inventory into `piner-content-cms` without turning copy into business policy.
10. Author fresh ADRs only after current decisions are approved; do not import colliding legacy ADR numbers.
11. Create fresh implementation branches from current `main` only after each feature reaches `READY_FOR_CODEX`.

## Founder decisions required now

No runtime decision is required merely to preserve the legacy work safely. The immediate safe work mode is `SPEC_WORK`.

The first Founder review should focus on **feature boundaries and product intent**, not implementation details. In particular:

1. confirm or adjust the candidate feature map above;
2. confirm that the frozen Piner prototype remains UX reference only;
3. choose the first slice to reconcile to `APPROVED` (recommended: `piner-member-experience` + `member-authentication` as the shell/trust prerequisite pair);
4. decide later, within each slice, which configurable values are true Founder policy versus curriculum/content definition or presentation metadata.

## Required next action

Create current-main `PROPOSED` specs and registry entries for the accepted Piner feature map, starting with the shell/trust prerequisite pair, then reconcile each branch evidence set through the canonical Feature Governance Gate.

Do not create a runtime handoff until the corresponding proposal reaches Founder approval and technical readiness.

## No-go instructions

Until the relevant feature reaches current governance readiness:

- do not merge `feat/piner-content-cms` into Core or Team OS main;
- do not rebase the legacy branch onto main as a shortcut;
- do not cherry-pick material runtime commits;
- do not run branch migration `0008` against local-shared, staging, or production D1 as a promotion step;
- do not deploy the legacy Worker or Team OS branch;
- do not infer authority from legacy `APPROVED` frontmatter;
- do not turn prototype mock logic into canonical API/domain behavior;
- do not preserve Founder email allowlist authorization as a compatibility bypass;
- do not create fresh runtime branches until the target feature is approved and handoff-ready.

## Reviewer conclusion

- Intake completed by: ChatGPT governance reconciliation agent
- Date: 2026-08-18
- Founder decision required now: `YES` — feature-boundary/product-intent confirmation before registry proposal split is finalized
- Safe next work mode: `SPEC_WORK`
- Primary cluster disposition: `RECONCILE`
- Issue: `vmtct/pino-core#12`
