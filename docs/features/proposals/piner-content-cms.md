---
title: Piner Content CMS
feature_id: piner-content-cms
document_type: FEATURE_SPEC
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Governance reconciliation proposal from Piner issue #12; legacy CMS runtime and migration are evidence only
surfaces: piner, pino-core, pino-team-os
related_adrs: docs/adr/0016-policy-center-domain-owned-policy-governance.md
code_modules:
---

# Piner Content CMS

## Intent

Give Founder one canonical control surface for learner/Parent-facing Piner product copy while preserving stable semantic keys, coherent releases, safe runtime fallback, auditability, and strict separation from business policy.

The strongest legacy finding is retained:

> Core owns published Piner copy; TOS edits it; Piner renders it.

The legacy `feat/piner-content-cms` branch, its ADR number collision, migration `0008`, runtime implementation, and Founder email allowlist are evidence only and must not be promoted wholesale.

## Boundary

Piner Content CMS owns configurable **presentation copy**, such as:

- headings and descriptions;
- CTA labels;
- navigation labels;
- badges;
- helper/empty/locked states;
- family-facing Membership explanations;
- Practice/Explore/Household modal copy;
- Premium-comparison explanatory copy;
- static learner/Parent product language.

It does **not** own:

- eligibility/access rules;
- Membership lifecycle;
- Session/Booking/Registration behavior;
- capacity;
- Journey progression;
- Practice entitlement;
- Attendance;
- pricing/business calculations;
- feature flags;
- learner-specific dynamic state;
- Syllabus/curriculum lesson content unless a separate content feature explicitly maps it.

## Canonical ownership

Approved direction for reconciliation:

- `pino-core` owns the canonical Content Registry, draft/version/release semantics, publication, rollback, audit, and runtime read contract;
- D1 is the intended canonical persistence for this feature unless technical readiness proves a current-main reason to choose otherwise;
- `pino-team-os` Founder workspace is the editing/control surface only;
- Piner consumes a read-only Core content bundle and does not query D1 directly;
- source-controlled fallback values remain available for safe bootstrap/degraded operation.

This is not a Policy Center feature merely because Founder can edit values. Product copy is presentation content, not a business-operating policy.

## Semantic keys

Content keys are stable machine contracts and describe product meaning rather than component structure.

Examples:

- `piner.nav.home`
- `piner.membership.experience.label`
- `piner.membership.experience.ended`
- `piner.explore.premium.locked_badge`
- `piner.explore.premium.locked_cta`
- `piner.practice.left_hand_gate.title`

Rejected naming style:

`PinerPrototypeV23.Card2.Label3`

Component names, DOM structure, CSS selectors, and prototype version numbers are not content identity.

## Locale

`vi-VN` is the initial locale.

Registry/release contracts should be locale-aware so future locales do not require changing semantic key meaning. This proposal does not approve a multilingual Founder workflow beyond preserving that extension path.

## Fallback -> Draft -> Release model

Each registered semantic key has a source-controlled fallback value.

Conceptual states:

1. **Fallback** — application-safe source value.
2. **Draft** — Founder working value, private to control plane.
3. **Published Version** — immutable value included in a release.
4. **Release** — coherent published snapshot for one product/locale.

Runtime Piner sees:

- latest published release when one exists;
- otherwise fallback registry.

Runtime must never see un-published drafts.

## Save Draft

Saving a draft changes Founder working state only.

Invariants:

- does not change public/runtime bundle;
- validates semantic key and value type/placeholder contract;
- preserves actor/time provenance;
- is idempotent/revision-safe under retry/concurrent editing.

## Publish

Publish creates one coherent release containing the effective registry snapshot.

Invariants:

- all included values become effective together;
- runtime never observes a mixed partial vocabulary caused by sequential key updates;
- release/version history is immutable;
- publish is a distinct privileged action from draft edit;
- successful publication is audited.

## Rollback

Rollback to a historical release never rewrites that historical release.

Instead it creates a **new later release** whose effective values reproduce the selected historical snapshot.

This keeps history monotonic and explainable.

## Placeholders

Copy may contain explicitly declared named interpolation placeholders such as:

`{studentName}`

The CMS stores/validates presentation templates only. Runtime presentation code substitutes approved runtime values.

CMS templates must not execute business logic or arbitrary code.

Technical readiness must define placeholder schema/validation so Founder cannot accidentally publish a copy string that requires unknown placeholders.

## Vocabulary baseline

Current Founder-approved Piner family-facing baseline includes:

- `Khám Phá`
- `Trải nghiệm`
- `Trải nghiệm đã kết thúc`
- `Premium`
- `Premium đã kết thúc`
- `Chỉ trong Trải nghiệm`

Internal enums such as `TRIAL_PREMIUM`, `EXPIRED_PREMIUM`, or other domain keys remain independent from learner copy.

CMS may change wording but cannot merge or redefine distinct canonical provenance such as Experience-ended versus paid-Premium-ended.

## Runtime contract

Conceptual read boundary:

`GET /v1/piner/content?locale=vi-VN`

Response should carry release/fallback metadata plus a complete semantic key/value bundle suitable for Piner rendering.

Piner should resolve content through a typed helper with a code fallback, conceptually:

```ts
copy("piner.explore.premium.locked_badge", {
  fallback: "Chỉ trong Trải nghiệm"
})
```

Exact transport/schema names are technical-readiness work.

The public/read bundle contains no learner-specific or privileged data and may be cacheable subject to release consistency requirements.

## Founder/TOS workspace

Recommended Founder surface:

`/founder/content/piner`

Expected capabilities:

- search semantic key/value;
- filter/group by Piner surface/section;
- see fallback, current Published value, and Draft value distinctly;
- save individual drafts;
- publish current draft set as one release;
- inspect release history;
- rollback by publishing a new release from a historical snapshot;
- show actor/time/version/audit context;
- preview copy safely without treating preview as publication.

The TOS UI is not authorization authority.

## Access Control

The legacy Founder email allowlist is explicitly rejected as future authorization.

Candidate permission keys for Founder review:

- `content.piner.view`
- `content.piner.edit`
- `content.piner.publish`
- `content.piner.rollback`

Recommended v1 scope: **GLOBAL only** for all four keys because Piner product copy is one global product/locale registry, not Center/Path/RunningClass-local copy.

If future center/path-specific copy becomes a real product need, it requires an explicit new scoping decision rather than overloading v1.

Backend flow:

`Cloudflare Access -> canonical TOS User -> permission @ GLOBAL -> Core content command -> audit`

Email address, Access group, UI route, hidden button, or client claim never substitutes for canonical authorization.

## Platform Foundations Review

### F1 — IN_PROGRESS

Core should own canonical content-entry/version/release IDs and semantic key registry. Exact schema must be designed from current main rather than copied from legacy migration `0008`.

### F2 — CONFLICT RESOLVED IN DIRECTION, permission keys pending approval

Legacy `FOUNDER_EMAIL` authorization conflicts with canonical TOS Access doctrine and must not survive. Proposed permissions are GLOBAL-only. Runtime read contains only non-private product copy.

### F3 — IN_PROGRESS

Need exact draft/version/release lifecycle, locale semantics, release numbering/version identity, key deactivation/retirement behavior, and effective-time/caching rules.

Historical release meaning must remain immutable.

### F4 — GAP

Technical readiness must define:

- draft revision/concurrent edit protection;
- publish atomicity/coherent snapshot;
- idempotent publish/rollback command receipts;
- registry sync behavior when source fallback keys are added/retired;
- no draft leakage under concurrent reads;
- D1 query/transaction strategy appropriate to Worker limits without per-key correctness races.

### F5 — IN_PROGRESS

Material events:

- content draft saved/changed;
- release published;
- rollback release published;
- registry/key lifecycle change where material.

Audit records actor User, action, target/release, relevant prior/resulting version context, timestamp, and request/correlation ID. Audit must not duplicate full large content snapshots unnecessarily if canonical version references are sufficient.

### F6 — ALIGNED

Copy is presentation content, not business Policy.

CMS cannot change Membership/access/booking/progression/attendance/capacity/authentication behavior. Business rules remain in owning domains/Policy Center where appropriate.

### F7 — GAP

Need stable errors for unauthorized action, unknown/retired key, invalid placeholder/template, draft conflict, stale revision, publish conflict, rollback target not found, persistence failure, and runtime fallback/degraded read behavior.

## Founder Review / Decisions Required

Before approval, confirm:

1. Core/D1 is the canonical owner for Piner product copy, with TOS Founder as editor and Piner as read-only consumer.
2. Keep semantic product-meaning keys and source-controlled fallback for every registered key.
3. Keep Draft separate from Published and Publish as one coherent release.
4. Rollback always creates a new release rather than rewriting history.
5. Use `vi-VN` as initial locale while keeping the storage/read contract locale-aware.
6. Approve the four GLOBAL-only TOS permissions: `content.piner.view/edit/publish/rollback`.
7. Confirm CMS never controls business policy/feature flags/pricing and never evaluates arbitrary business logic.
8. Confirm production implementation must be redesigned from current main; legacy migration/runtime may inform design but is not executable authority.

## Acceptance Criteria for approval direction

- semantic keys are stable and independent of component/prototype names;
- every key has source fallback;
- draft edits never leak to runtime;
- publish creates one coherent immutable release;
- rollback creates a new later release;
- runtime reads published bundle or fallback only;
- Founder writes use canonical TOS Access Control rather than email allowlist;
- product copy cannot mutate access/Membership/Booking/Journey policy;
- initial vocabulary supports current Piner family-facing terminology;
- implementation does not cherry-pick legacy migration/runtime wholesale.

## Non-goals

- general PINO multi-surface CMS;
- Syllabus authoring;
- media asset management;
- campaign editorial feed;
- pricing/feature flags;
- business Policy Center replacement;
- arbitrary rich-code execution in copy templates;
- multilingual translation workflow in v1 beyond locale-aware architecture.

## Technical Readiness

Not ready. After Founder approval, design current-main schema, registry sync, version/release persistence, placeholder validation, D1 transaction/query strategy, public read bundle, Founder command APIs, permission enforcement, audit events, caching, tests, and migration from source fallback/legacy evidence if useful.

Do not run or cherry-pick legacy `0008_piner_content_registry.sql` before a current-main handoff authorizes a fresh migration.

## Related

- `../approved/tos-access-control.md`
- `../approved/piner-home-scene.md`
- `../approved/membership-continuity.md`
- `piner-member-experience.md`
- `../intakes/piner-cluster-issue-12-2026-08-18.md`
- Legacy evidence: `feat/piner-content-cms:docs/features/approved/piner-content-cms.md`
