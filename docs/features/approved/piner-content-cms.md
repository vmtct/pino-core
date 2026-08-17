---
title: Piner Content CMS
spec_status: APPROVED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Founder-approved behavior and implementation authority
surfaces: piner, pino-team-os
related_adrs: 0016-piner-content-core-d1
code_modules: src/modules/content, src/transport/http/routes/piner-content.ts, src/transport/founder/founder-transport.ts
---

# Piner Content CMS

## Intent

Give the Founder one canonical place to manage learner/parent-facing Piner product copy while preserving coherent releases, stable terminology, safe runtime fallbacks, and separation from business rules.

## Behavior

- Founder can browse Piner copy by surface/section, search semantic keys and visible values, edit a draft value, publish all current draft changes as one release, view release history, and roll back to a prior release by publishing a new snapshot.
- Runtime Piner reads the latest published release from Core.
- Before any release exists, Core returns the seeded fallback registry so Piner remains complete.
- A draft edit is not visible to runtime Piner until Publish.
- Publish applies the complete registry atomically as a coherent release.
- Rollback never rewrites history. It creates a new release whose values reproduce the selected historical release.

## Domain Rules

1. Core/D1 is authoritative for Piner product copy.
2. Semantic content keys are stable references and must describe product meaning, not implementation components. Example: `piner.explore.premium.locked_badge`.
3. Canonical registry/release/version entities use Core UUIDv7 IDs.
4. `vi-VN` is the initial locale. The storage and API contracts are locale-aware so additional locales can be added without changing key semantics.
5. Every registered key has a source-controlled fallback value.
6. Founder drafts are private control-plane data. Runtime/public read contracts expose only the latest published snapshot or fallbacks when no release exists.
7. Copy may contain named interpolation placeholders such as `{studentName}`. Presentation code is responsible for substituting runtime values; the CMS does not evaluate business logic.
8. CMS values may change labels, descriptions, CTA text, helper text, empty/locked states, modal copy, navigation labels, membership presentation, and similar learner-facing language.
9. CMS values must not determine eligibility, membership state, booking lifecycle, capacity, progression, authentication, attendance, or access policy.
10. Internal enums/state keys such as `TRIAL_PREMIUM`, `EXPIRED_PREMIUM`, and `TRIAL_EXPIRED` remain implementation/domain language unless separately changed by an approved domain decision.
11. Trial-origin completion and paid Premium attrition remain distinct domain provenance even if their presentation is configured in CMS.

## UX Implications

Founder surface groups copy by Piner surface:

- Global / Navigation / Membership
- Trang chủ
- Hành trình
- Thành quả
- Khám Phá
- Practice
- Household
- Premium comparison

The editor should show semantic key, currently published value, draft value when present, and fallback. Draft/published state must be visually explicit. Publish must be an intentional action separate from Save Draft.

## Initial vocabulary baseline

The initial registry is seeded from the Founder-approved Piner Product UI v1 vocabulary, including:

- `Khám Phá`
- `Trải nghiệm`
- `Trải nghiệm đã kết thúc`
- `Premium`
- `Premium đã kết thúc`
- `Chỉ trong Trải nghiệm`

`Trial`, `Dùng thử`, `Expired`, and `hết hạn` are not learner/parent-facing baseline vocabulary for the Experience lifecycle.

## Acceptance Criteria

- `GET /v1/piner/content?locale=vi-VN` returns a complete key/value object and release metadata when published.
- The public contract never returns Founder draft values.
- Founder can save a draft for a semantic key without changing the public bundle.
- Publishing creates one new release and makes all current drafts effective together.
- Rolling back creates a later release; historical releases remain immutable.
- Founder operations emit audit events.
- Piner can render safely from fallback values if no release exists.
- The copy registry includes the static learner/parent-facing shell vocabulary required by the frozen Piner UI reference.

## Non-goals

- Pricing configuration.
- Feature flags.
- Access/booking/membership rules.
- Syllabus lesson content or learner-specific data.
- R2 media management in this phase.
- Migrating unrelated PINO web CMS/configuration from Notion.

## Related

- `docs/adr/0016-piner-content-core-d1.md`
- `docs/features/approved/piner-ui-language-and-journey-context.md`
- `docs/features/approved/piner-membership-lifecycle-provenance.md`
