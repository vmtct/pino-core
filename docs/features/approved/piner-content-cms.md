---
title: Piner Content CMS
feature_id: piner-content-cms
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: APPROVED_NOT_IMPLEMENTATION_READY
canonical_repo: pino-core
authority: Founder-approved Piner product-copy registry, release, rollback, and Founder access contract
surfaces: piner, pino-core, pino-team-os
related_adrs: docs/adr/0023-piner-content-cms-release-model.md
code_modules:
---

# Piner Content CMS

## Intent

Give Founder one canonical control surface for learner/Parent-facing Piner product copy while preserving stable semantic keys, coherent releases, safe runtime fallback, auditability, and strict separation from business policy.

Doctrine:

> Core owns published Piner copy. TOS edits it. Piner renders it.

The pre-Governance `feat/piner-content-cms` branch, its conflicting ADR number, migration `0008`, runtime implementation, and Founder-email allowlist are evidence only and are not executable authority.

## Boundary

Piner Content CMS owns configurable presentation copy such as headings, descriptions, CTA labels, navigation labels, badges, helper/empty/locked states, family-facing Membership explanations, Practice/Explore/Household modal copy, Premium-comparison copy, and other static learner/Parent language.

It does not own eligibility/access rules, Membership lifecycle, Session/Booking/Registration behavior, capacity, Journey progression, Practice entitlement, Attendance, pricing/business calculations, feature flags, learner-specific dynamic state, or Syllabus/curriculum lesson content unless separately governed.

## Canonical ownership

Approved v1 ownership:

- `pino-core` owns the canonical content registry, entries/versions/releases, draft state, publication, rollback, audit, and runtime read contract;
- Cloudflare **D1** is the canonical persistence target for this feature;
- `pino-team-os` Founder workspace is the editing/control surface only;
- Piner consumes a read-only Core content bundle and never queries D1 directly;
- source-controlled fallback values exist for every registered key and remain usable before the first release or during bounded degraded operation.

Piner Content is not Policy Center simply because Founder can edit it. Copy is presentation content, not business-operating policy.

## Semantic keys

Content keys are stable machine contracts describing product meaning, not component structure.

Examples:

- `piner.nav.home`
- `piner.membership.experience.label`
- `piner.membership.experience.ended`
- `piner.explore.premium.locked_badge`
- `piner.explore.premium.locked_cta`
- `piner.practice.left_hand_gate.title`

Component names, prototype versions, DOM structure, and CSS selectors must never become canonical content identity.

## Locale

`vi-VN` is the initial locale.

Registry/release/read contracts are locale-aware so future locales can be added without redefining semantic-key meaning. V1 does not require a full multilingual translation workflow.

## Fallback -> Draft -> Release

Each registered key has a source-controlled fallback value.

Conceptual states:

1. **Fallback** — application-safe source value.
2. **Draft** — private Founder working value.
3. **Published Version** — immutable value included in a release.
4. **Release** — coherent published snapshot for one product/locale.

Runtime Piner sees only:

- the latest published release, when one exists; or
- the fallback registry before any release exists / in explicitly bounded fallback behavior.

Founder drafts must never leak to the runtime/public bundle.

## Save Draft

Saving a draft changes control-plane working state only.

Requirements:

- public/runtime output remains unchanged;
- semantic key, value type, and placeholder contract are validated;
- actor/time provenance is retained;
- retry/concurrent edit behavior is revision-safe and idempotent at the command boundary.

## Publish

Publish creates one coherent release containing the effective registry snapshot.

Invariants:

- all values in the release become effective together;
- runtime never observes a partially published vocabulary caused by sequential per-key updates;
- release/version history is immutable;
- `edit` and `publish` are separate capabilities;
- successful publication is audited.

## Rollback

Rollback never rewrites an old release.

Selecting historical release `R` creates a **new later release** whose effective values reproduce the selected snapshot. Release history remains monotonic and explainable.

## Source registry evolution

Technical implementation may sync source-controlled registry metadata/fallbacks into D1, but source evolution must preserve historical release integrity.

Rules:

- adding a source key creates a new registered key/fallback without rewriting historical releases;
- retiring a source key must not delete historical versions needed to interpret old releases;
- registry synchronization must not overwrite Founder-published release history;
- source fallback remains code-reviewed application safety, not an implicit publish action.

## Placeholders

Copy may contain explicitly declared named interpolation placeholders such as `{studentName}`.

The CMS stores/validates templates only. Runtime presentation code substitutes approved values.

Templates cannot execute arbitrary code or business logic. Publish must reject unknown/invalid placeholders according to the registered placeholder contract.

## Vocabulary baseline

Current family-facing baseline includes:

- `Khám Phá`
- `Trải nghiệm`
- `Trải nghiệm đã kết thúc`
- `Premium`
- `Premium đã kết thúc`
- `Chỉ trong Trải nghiệm`

Internal enums remain independent. Copy may change wording but cannot merge or redefine distinct domain provenance such as Experience-ended versus paid-Premium-ended.

## Runtime read contract

Conceptual boundary:

`GET /v1/piner/content?locale=vi-VN`

The response carries release/fallback metadata plus a complete semantic key/value bundle suitable for Piner rendering.

Piner should use a typed content helper with a code fallback rather than direct component-specific string lookups.

The read bundle contains no learner-specific or privileged data and may be cached subject to release-consistency requirements.

## Founder/TOS workspace

Recommended surface:

`/founder/content/piner`

Expected capabilities:

- search semantic key/value;
- filter/group by Piner surface/section;
- distinguish fallback, current Published, and Draft values;
- save individual drafts;
- publish the effective draft set as one coherent release;
- inspect release history;
- rollback by creating a new release from historical content;
- expose actor/time/version context;
- preview safely without treating preview as publication.

TOS UI is not authorization authority.

## Access Control

The legacy `FOUNDER_EMAIL` allowlist is rejected as future authorization.

Approved permission keys:

- `content.piner.view`
- `content.piner.edit`
- `content.piner.publish`
- `content.piner.rollback`

All four are valid at **GLOBAL only** in v1 because Piner copy is one global product/locale registry, not Center/Path/RunningClass-local content.

Authorization flow:

`Cloudflare Access -> canonical TOS User -> permission @ GLOBAL -> Core content command -> audit`

Email address, Access group, route visibility, hidden button, role name, or client-supplied claim never substitutes for Core authorization.

## Platform Foundations Review

### F1 — COMPLETE

Core owns canonical content-entry/version/release identity and semantic-key registry. Exact D1 schema is technical-readiness work and must be designed from current main rather than copied from the legacy migration.

### F2 — COMPLETE

Founder mutations use the four GLOBAL-only canonical permissions above. Runtime read is non-private product copy. The legacy email allowlist is explicitly non-authoritative.

### F3 — COMPLETE

Draft, immutable version, release, locale, retirement, and rollback semantics are explicit. Historical release meaning is immutable. Exact numbering/identifier/cache-effective-time details remain implementation design.

### F4 — COMPLETE in product contract

Implementation must provide revision-safe drafts, coherent atomic publish, idempotent publish/rollback, registry-sync integrity, no draft leakage, and bounded D1 query/transaction behavior. Exact SQL/index/query strategy belongs to technical readiness.

### F5 — COMPLETE

Material events include draft change, release publication, rollback publication, and material registry/key lifecycle change. Audit records actor, target/release, relevant prior/resulting version context, timestamp, and correlation context without needlessly duplicating whole snapshots when canonical references suffice.

### F6 — COMPLETE

Copy is presentation content, not Policy Center business policy. CMS cannot change Membership, access, Booking, Journey, Practice, Attendance, capacity, authentication, pricing, or feature behavior.

### F7 — COMPLETE in product contract

Stable failure classes must cover unauthorized action, unknown/retired key, invalid placeholder/template, stale draft revision, publish conflict, rollback target missing, persistence failure, and runtime fallback/degraded read. Exact transport error codes belong to technical readiness.

## Acceptance Criteria

- Core/D1 is canonical owner of Piner product copy.
- Semantic keys are stable and independent from prototype/component names.
- Every registered key has a source fallback.
- Draft changes never leak to runtime.
- Publish creates one coherent immutable release.
- Rollback creates a new later release and never rewrites history.
- `vi-VN` works as the initial locale while contracts remain locale-aware.
- Founder writes use `content.piner.*` permissions at GLOBAL, not email allowlists.
- Piner consumes published/fallback content through Core rather than direct D1 access.
- CMS never becomes Membership/access/Booking/Journey policy or arbitrary code execution.
- Legacy migration/runtime may inform design but cannot be cherry-picked as authority.

## Non-goals

- general PINO multi-surface CMS;
- Syllabus authoring;
- media asset management;
- campaign editorial feed;
- pricing or feature flags;
- Policy Center replacement;
- arbitrary rich-code execution;
- full multilingual workflow in v1.

## Technical Readiness

Not handoff-ready. A future current-main handoff must define fresh D1 schema/migration, source-registry sync, placeholder validation, release/version transaction strategy, runtime bundle/cache semantics, Founder command APIs, authorization/audit integration, tests, and any safe legacy-data import strategy.

Do not run or cherry-pick legacy `0008_piner_content_registry.sql` before that handoff authorizes a fresh migration.

## Related

- `tos-access-control.md`
- `piner-home-scene.md`
- `membership-continuity.md`
- `piner-explore.md`
- `../proposals/piner-member-experience.md`
- `../intakes/piner-cluster-issue-12-2026-08-18.md`
- `../../adr/0023-piner-content-cms-release-model.md`
