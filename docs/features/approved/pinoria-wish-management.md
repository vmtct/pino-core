---
title: Pinoria Wish Management
document_type: FEATURE_SPEC
feature_code: PNR-WISH
feature_id: pinoria-wish-management
feature_kind: PRODUCT_CAPABILITY
domain: PINORIA
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved Wish management v1 and implementation authority
surfaces: pino-core, pino-team-os
---

# Pinoria Wish Management

## Intent

Pinoria Wish turns earned Energy Seeds into a durable collectible loop while keeping economy, pity, banner lifecycle, release scheduling, and draw results canonical in Core. Back Office is the management surface for Wish content and release configuration; TOS is the staff execution surface; Pinoria TV presents an already-resolved reveal and never decides or mutates a draw.

A featured Wearable banner spotlights the lore owner of one signature wearable set. Drops remain wearable/item outcomes governed by the published Wish rule and banner snapshot. Energy Seeds are earned-only Wish currency in this contract; direct currency purchase is not part of Wish v1.

## Canonical product rules

- `LIMITED_WARDROBE` is the primary featured Wearable family.
- Learner pity and featured guarantee are scoped by `(student_profile_id, family_key)`, not by banner ID. Rotating, retiring, or replacing a banner never resets family progress.
- One `LIMITED_WARDROBE` release phase has exactly two featured slots. A third slot is invalid.
- Banners in one release phase inherit the phase family, start/end window, exact published `rulesVersion`, and immutable rule hash.
- Slot metadata is `NEW | RERUN | SEASONAL`. Release role changes merchandising meaning only; it does not change odds, pity, guarantee, ownership, or draw resolution.
- Two featured Wearable banners in the same phase may overlap because the phase is their shared scheduling authority. Separate published phases in the same family may not overlap.
- When more than one featured banner is active for a family, TOS must present the canonical choices explicitly; selection changes the target banner only and cannot fork or reset family pity/guarantee.
- Published Wish rules are immutable snapshots. Economy changes require a new rule version and never rewrite historical draws.
- A reveal animation follows an already-resolved Core result. TOS/TV must not add roulette-stop, pick-a-card, or other client controls that imply the learner can alter the resolved outcome.
- The first canonical transition of one Attendance record to `PRESENT` earns exactly one Energy Seed. The Attendance ID is the earning reference, so replay or later `ABSENT -> PRESENT` restoration cannot mint a second Seed. A later correction to `ABSENT` does not claw back an already-earned Seed.
- Founder may neutralize one exact Attendance-earned Seed event only through the audited correction contract: Core derives the debit from the immutable earn row, appends correction provenance, never rewrites Attendance or the original resource ledger, and makes replay converge on the same correction.

## Canonical model and existing runtime

Core Wish owns:

- Original Bearer catalog entries;
- Wearable Sets, Wearables, and Variants;
- versioned Wish economy rules;
- Wish banners and immutable publish snapshots;
- Wish release phases and two featured slots;
- learner Energy Seed wallet interactions for Wish;
- family-scoped pity / featured guarantee;
- Wish draws, history, resonance/wardrobe effects produced by the draw engine;
- TV reveal records and canonical presentation payloads.

The current runtime is materialized by Wish migrations `0046`, `0047`, `0048`, `0049`, `0050`, `0055`, and release-phase migration `0058`, plus the `src/modules/wish` application/domain/infrastructure modules. Migration numbers are implementation ordering, not feature identity. Attendance remains canonical in Participation; Wish only consumes the resulting canonical Attendance identity as an idempotent earning reference.

## Lifecycles

### Economy rule

`DRAFT -> PUBLISHED -> RETIRED`.

A published rule has an immutable definition hash. A release phase may reference only an exact published rule/hash.

### Release phase

`DRAFT -> PUBLISHED -> RETIRED`.

- Draft phases may be edited with optimistic `expectedVersion`.
- Publish requires a still-published exact rule hash and no overlapping published phase in the same family.
- Published phase fields are immutable.
- Banner assignment is allowed only while the phase is `PUBLISHED` and the target banner is `DRAFT`.
- A phase cannot retire while a linked banner is `SCHEDULED` or `ACTIVE`.

### Banner

`DRAFT -> SCHEDULED -> ACTIVE -> RETIRED`.

A release-phase assignment writes the authoritative phase family/window/rule, featured slot, and release role onto the DRAFT banner and advances banner version. Assigned DRAFT banners cannot drift independently from phase authority.

## Staff and presentation behavior

- Founder/control-plane configuration manages Wish catalog, rule versions, release phases, banner snapshots, and lifecycle through the existing private Founder transport.
- Ordinary BO entry or a Manager identity does not itself authorize Wish configuration. Manager delegation requires a separately approved Access slice and is not inferred from this UI.
- TOS Wish reads require canonical `pinoria.wish.view` and TOS draw/Activity execution requires canonical `pinoria.wish.draw` or the owning Activity permission path in authorized Center context.
- TOS derives learner/Center context from canonical records and uses replay/idempotency evidence for mutations.
- Generic Pinoria Activity availability projects every current featured Wish choice in canonical slot order; the browser sends only an opaque Core-projected selection and Core validates it again at execution time.
- Pinoria TV consumes canonical presentation/reveal state. Playback, reconnect, and replay do not mutate Wish economy or create another draw.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Core `wish` is authority for Wish catalog, rules, release phases, banners, pity, draws, and reveal state. Student Profile, Center, Visit, Access User, and Activity definitions remain owned by their canonical modules and are referenced through explicit contracts. Core UUIDv7 IDs are canonical; keys such as `phaseKey`, `bannerKey`, `rulesVersion`, asset keys, email, and UI labels are presentation/configuration keys, not canonical identity. Team OS owns no Wish persistence and must not query Core D1.

### F2. Access Control, Actor Context, and Trust Zone

Wish management is a private Founder/control-plane capability in this slice. The existing Founder transport authenticates the Founder actor and is the only mutation authority used by the BO management UI. The BO page placement is presentation, not authorization; `team.bo.access` alone does not grant Founder Wish mutation authority.

Operational TOS Wish reads/draws remain staff/internal and are authorized server-side through canonical Access using `pinoria.wish.view` and `pinoria.wish.draw` with Center scope plus required learner/Visit context. Missing identity, inactive/unlinked principal, missing surface entitlement, absent feature permission, invalid Center/learner relationship, or spoofed client target denies. No new BO Wish permission is introduced by this spec.

### F3. Lifecycle and Time

Rule, phase, and banner lifecycles above are explicit canonical state. Start/end timestamps are stored as ISO instants and evaluated by Core; Team UI may render in `Asia/Ho_Chi_Minh` without changing the instant. Release windows are scheduled state, not inferred from UI visibility. Historical draws, lifecycle records, and audit evidence are not destructively deleted for rotation convenience.

### F4. Mutation Safety, Idempotency, and Concurrency

Core D1 constraints/triggers and application services are the correctness boundary. Draft edits and lifecycle commands use optimistic versions. Release phase publish protects same-family window overlap and exact rule hash. Slot assignment rejects out-of-range slots, duplicate occupied slots, stale banner versions, non-DRAFT banners, and non-PUBLISHED phases. Draw mutations use command replay evidence/idempotency and persist wallet, family pity, ownership/resonance/wardrobe effects, draw result, and reveal state in the owning transaction boundary. Team OS adds no competing read/check/write invariant.

### F5. Audit and Change Provenance

Founder rule, catalog, banner, release-phase lifecycle, phase assignment, and bounded Attendance-earn correction mutations use Core domain history/audit contracts. Release phase create/edit/publish/retire and banner phase assignment emit their registered audit actions; lifecycle records remain historical evidence. Founder Energy Seed correction appends an immutable audit event keyed to the original Attendance earn ledger row while preserving that row and Attendance unchanged. TOS draw provenance is preserved by the canonical draw/idempotency records. Team OS creates no canonical audit database and must not log secrets or unnecessary child data.

### F6. Policy, Configuration, and Decision Ownership

`INVARIANT`: earned-only Energy Seeds for Wish v1; one Seed per Attendance record that first reaches canonical `PRESENT`, with no replay remint and no retroactive claw-back; Founder correction may neutralize only one exact Attendance earn with append-only provenance, no Attendance/ledger rewrite, no double debit, and no negative balance; family-scoped pity/guarantee; exactly two `LIMITED_WARDROBE` featured slots; release role is metadata only; no pity reset on rotation; Core-resolved outcome before TV playback; immutable published snapshots.

`POLICY`: Wish economy probabilities, pity thresholds/curve, featured rate, Perfect Memory rate, and rarity Echo values are Founder-configurable, versioned Wish-domain policy. The Wish domain owns validation, snapshot/hash semantics, and runtime interpretation; this spec does not migrate them into a generic Policy Center interpreter.

`OPERATIONAL_DECISION`: authoring catalog content, selecting a published economy version for a phase, release phase window, featured banner assignment, slot number, release role, banner presentation, schedule/activate/retire decisions.

`DEPLOYMENT_CONFIG`: Cloudflare bindings, Access issuer/audience, worker names, environment IDs, secrets, host routing, and staging/production selection. Deployment config never substitutes for business policy.

### F7. Errors, Observability, and Operational Failure

Callers receive stable structured Wish/domain errors for invalid input, unavailable entities, invalid lifecycle state, stale version, phase overlap, occupied slot, unsupported/unpublished rules, unavailable banner, wallet/pity conflict, and authorization denial. Core request IDs remain the cross-boundary trace. Team OS returns bounded UI errors and must not expose stack traces, tokens, raw D1/vendor payloads, or sensitive learner data. Core/Team binding failure fails closed; there is no local mock, Notion, or D1 fallback in runtime management.

## Team Surface Decision

```yaml
surface: DUAL
primary_device: DESKTOP

tos:
  app_family: PINORIA
  entry_context: existing /pinoria learner Activity panel
  footer_items: []
  theme: inherited PINORIA
  primary_action: select featured banner then execute Wish Activity
  capture_requirements: [canonical learner, Center, open Visit]

bo:
  sidebar_group: Pinoria
  subnavigation: existing /bo/pinoria-wish
  primary_layout: FORM

shared:
  permission_context: Founder/control-plane authority for BO configuration; canonical Center-scoped Wish view/draw authority for TOS
  cross_domain_links: canonical Wish catalog, rules, release phases, banners, Activity execution, learner Wish state, and TV reveal projections

founder_layout_review: APPROVED
```

This inherits the already-approved BO Pinoria slot and existing TOS `/pinoria` Activity surface. It adds no global navigation family, TOS app family, footer item, or TV-specific execution path.

## Acceptance Criteria

- Core exposes canonical Founder management for catalog, versioned economy rules, release phases, banners, validation, lifecycle, and slot assignment.
- A `LIMITED_WARDROBE` phase cannot publish with an unsupported rule, same-family overlap, or capacity other than two.
- Published phase assignment supports slots 1 and 2 only, inherits exact phase family/window/rule, and rejects duplicate/out-of-range slots or stale/non-DRAFT banners.
- Both active banners in one phase project the same phase key/rule state and a learner reads the same family pity/guarantee from either banner.
- A canonical `PRESENT` Attendance earns exactly one Energy Seed atomically with settlement/correction; `ABSENT` earns none, replay cannot remint, and later correction to `ABSENT` does not claw back the Seed.
- Founder-private BO can neutralize one exact Attendance earn by its immutable ledger identity; the wallet debit, append-only correction audit, and replay receipt commit atomically, history retains both events, Attendance remains unchanged, and insufficient balance fails closed.
- A draw through TOS consumes earned Energy Seed exactly once; exact replay returns the same draw and does not double-spend or advance pity twice.
- Existing TOS `/pinoria` Activity UI can choose either ACTIVE featured banner from the same release phase through the same generic Activity execute route; selecting slot 2 resolves slot 2 while shared pity/guarantee remains one family state.
- Retiring/replacing one featured banner does not reset learner family pity.
- TV reveal/reconnect/replay presents canonical draw state without mutating Wish economy.
- BO `/bo/pinoria-wish` can present and operate release phases through the existing private Founder proxy without a new persistence layer or permission invention.
- Team and Core repository validation passes; production remains separately authorized.

## Non-goals

- Direct purchase or monetization of Energy Seeds.
- Arbitrary/manual Energy Seed grants, generic balance editing, or correction of non-Attendance economy events.
- Manager/general staff delegation of Founder Wish configuration.
- A new BO permission key or Access administration slice.
- Companion banner/evolution design, new banner families, or new pity families.
- C0-C6/Aura/fusion progression redesign beyond existing draw-owned outcomes.
- A generic policy/rules engine or migration of Wish semantics into Policy Center.
- New TV-specific business handlers, roulette/stop controls, or client-controlled outcome selection.
- A new TOS route, app family, footer item, or navigation path for banner choice.
- Production deployment, DNS, binding, Access grant, or production data/config mutation.

## Technical Readiness

Core Wish runtime, release phase 0058, Founder contracts, family-scoped persistence, TOS permissions, generic Activity execution, TV reveal projection, and Team `/bo/pinoria-wish` plus `/api/founder/**` private binding already exist. Runtime handoff v3 closes canonical `PRESENT` Attendance → Energy Seed earning. Runtime handoff v4 defines the bounded audited Founder correction needed to neutralize a Golden-Journey-created Attendance earn without rewriting business truth.

## Related

- `docs/platform-foundations.md`
- `docs/feature-governance.md`
- `docs/features/approved/tos-access-control.md`
- `docs/features/approved/pinoria-house-rollout.md`
