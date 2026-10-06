---
title: Pinoria Wardrobe & Loadout
feature_id: pinoria-wardrobe-loadout
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
surfaces: pino-core, pino-team-os
---

# Pinoria Wardrobe

## Canonical hierarchy
PNR-WARD is delivered as five ordered packets:
1. `PNR-WARD/F0-CATALOG` â€” canonical wearable item + variant catalog and BO control plane.
2. `PNR-WARD/F1-SET` â€” wearable-set membership, completion and synthesized render override.
3. `PNR-WARD/F2-LEARNER` â€” learner ownership and eight-slot loadout.
4. `PNR-WARD/F3-SESSION` â€” deterministic three-choice visit-bound selection for TOS + TV.
5. `PNR-WARD/F4-AUDIT` â€” immutable actor/mutation evidence and BO read plane.

Dependency order is F0 â†’ F1 â†’ F2 â†’ F3. F4 is cross-cutting and is emitted by learner/session mutations.
## F0-CATALOG authority
`PNR-WARD/F0-CATALOG` is the sole authority for what a Pinoria wearable is and how a wearable variant renders. WISH, SET, learner inventory and House projection reference WARD IDs; they do not redefine wearable identity or render metadata.

### WearableItem
Canonical fields include stable id/key/name, item type, wearable kind, optional canonical slot, description, collection/season/tags, gender compatibility, rarity stars, lifecycle status and default variant. Item type is `WEARABLE | ACCESSORY`. Wearable kind is `STANDARD | AURA_BACK | AURA_GROUND | PATH_MARK`; Accessory has no wearable kind.

Every `WEARABLE` consumes exactly one canonical visual-loadout slot. `STANDARD` uses the five body slots; Aura Back, Aura Ground and Path Mark use their matching dedicated slots. `ACCESSORY` is the only non-slot catalog item. Canonical eight-slot taxonomy is exactly:
- `HEAD/HAIR`
- `FACE`
- `HEADWEAR`
- `OUTFIT`
- `BACK`
- `AURA_BACK`
- `AURA_GROUND`
- `PATH_MARK`

Gender compatibility is `ALL | FEMALE | MALE` for v1. Rarity is an integer `1..5` and is descriptive catalog metadata; WISH owns probability, pity and drop semantics independently.

Lifecycle is `DRAFT | ACTIVE | ARCHIVED`. Active/archived records are never hard-deleted when referenced historically.
### WearableVariant
A variant is the canonical renderable unit referenced by downstream systems. It inherits slot identity from its parent item; variants must not change slots.

Render mode is exactly `LAYER | STANDALONE | WEBM` for F0. Variant render metadata may contain immutable asset references, poster/fallback asset where required, z/layer ordering, anchor, offset, scale, rotation, occlusion group, compatibility tags and revision/checksum evidence.

An ACTIVE variant must resolve all required assets and valid render metadata. `WEBM` requires a playable video asset plus poster/fallback. `LAYER` requires a transparent render asset. Preview must consume the same canonical renderer contract used by runtime consumers.

## WISH boundary
PNR-WISH may select/reference ACTIVE WARD variants and WARD sets while configuring banners. WISH must not create a parallel wearable catalog, redefine set membership, slot, render metadata, gender or rarity.

WISH owns release phase, banner position, NEW/RERUN/SEASONAL semantics, probability, pity, duplicate/resonance and draw execution. Successful wearable rewards grant ownership through WARD authority.

A WISH banner must fail validation/publish when a referenced WARD variant is DRAFT, ARCHIVED or render-invalid.
## F1-SET boundary
Set composition is intentionally outside F0. `PNR-WARD/F1-SET` owns set membership, collected/equipped completion and render override such as synthesized WEBM when all required pieces are equipped.

## F2-LEARNER boundary
Learner ownership, grant/revoke, equip/unequip, eight-slot loadout and avatar preview belong to F2. Owned is distinct from equipped.

## F3-SESSION boundary
F3 owns deterministic visit-bound candidate generation. For one `visitId`, Core resolves exactly three stable candidates from canonical learner ownership/loadout and policy version; TOS and TV consume the same set. Neither client randomizes locally.

## BO F0 presentation
The Founder-approved BO composition is a full-page catalog database/list. Selecting an item opens a right-side detail peek similar to a document side panel; on phone it becomes a near-full-height sheet while retaining list context behind it.

The list surfaces thumbnail, item/name, item type + wearable kind, optional slot, gender, rarity stars, variants, lifecycle and collection. Detail provides Overview, Variants, Preview and Usage. Variant editing includes render mode, assets and transforms. Usage is read-only downstream reference visibility.

## F0 permissions
- `pinoria.ward.catalog.view`
- `pinoria.ward.catalog.manage`
- `pinoria.ward.catalog.publish`

Manage edits draft content; publish controls activation/archive transitions. UI visibility never substitutes for Core authorization.
## F0 acceptance criteria
- BO can list/search/filter canonical wearable items and inspect usage without downstream mutation.
- Authorized users can create/edit DRAFT items and variants, including item type, wearable kind, optional slot, gender, rarity stars, lifecycle and render metadata.
- Publish fails closed for invalid/missing assets, invalid render mode metadata, archived parent, incompatible variant state or stale version.
- Item slot is inherited by variants and cannot diverge per variant; Aura Back, Aura Ground and Path Mark must use `AURA_BACK`, `AURA_GROUND` and `PATH_MARK` respectively; Accessory has no slot.
- WISH consumes WARD references and no longer acts as wearable-definition authority.
- No learner ownership/loadout, set completion, session selection, Shop/economy or production promotion is introduced by F0.

## Platform Foundations Review
### F1 Domain authority
WARD owns wearable item/variant identity and rendering; WISH only consumes references for distribution configuration.
### F2 Access and trust
Core authorizes BO catalog reads/mutations by stable permissions; Team never writes D1 directly.
### F3 Lifecycle and time
DRAFT â†’ ACTIVE â†’ ARCHIVED is explicit and versioned; historical references remain resolvable.
### F4 Mutation safety
Writes are optimistic-version protected and fail closed on invalid state/assets/references.
### F5 Audit and provenance
Catalog create/edit/publish/archive mutations record actor, subject, before/after version and request identity.
### F6 Policy and configuration
Eight slots, gender enum and rarity 1..5 are canonical F0 metadata; Wish drop math is explicitly outside this authority.
### F7 Errors and observability
Stable failures cover invalid metadata, missing asset, stale version, forbidden permission, archived reference and downstream-in-use conflicts.

## F1-SET authority
`PNR-WARD/F1-SET` is intentionally small. A Ward set defines only:
- stable set identity and lifecycle;
- which ACTIVE F0 wearable variants are members;
- one optional synthesized WEBM asset for the completed visual.

F1 does not duplicate item or variant metadata. Gender, rarity, slot, layer order, transforms, collection/season, rendition metadata and asset metadata remain F0 authority.

### Member semantics
Set membership references canonical F0 `variantId`. Member order is presentation-only in BO and does not redefine F0 layer order. The fallback preview is always resolved by the canonical renderer stacking the member variants using their F0 render contracts.
### Synthesized WEBM
A set may reference exactly one synthesized WEBM asset. BO supports either selecting an existing WEBM from the authorized R2 asset inventory or uploading a new WEBM through the platform media flow.

There is no separate poster/fallback asset in F1. When WEBM is unavailable, unsupported or intentionally bypassed, the renderer falls back to the stacked member layers resolved from F0.

F1 stores only the WEBM asset reference needed to resolve the file. R2/media provenance, checksum, MIME validation and upload lifecycle remain platform media concerns rather than duplicated Set metadata.

### Completion boundary
F1 defines membership but does not own learner state. `COLLECTED_SET` and `EQUIPPED_SET` are derived later by F2 from learner ownership/loadout against F1 membership. F1 itself does not persist learner completion state.

## F2-LEARNER authority
`PNR-WARD/F2-LEARNER` owns learner wearable ownership, grant/revoke, canonical eight-slot loadout, equip/unequip and learner render projection. Owned and equipped remain distinct state.

The eight canonical learner render slots are `HEAD/HAIR`, `FACE`, `HEADWEAR`, `OUTFIT`, `BACK`, `AURA_BACK`, `AURA_GROUND`, and `PATH_MARK`. The first five are STANDARD character-composition slots. The last three are effect slots.

### F1 Set render override
F2 derives `COLLECTED_SET` from ownership and `EQUIPPED_SET` from current loadout against ACTIVE F1 membership. Completion is derived state and is not persisted in F1.

When an ACTIVE set has all required members equipped, its synthesized WEBM replaces rendering for exactly the five STANDARD slots. Any other equipped STANDARD wearable remains stored in loadout state but is visually suppressed while the set WEBM is active.

`AURA_BACK`, `AURA_GROUND`, and `PATH_MARK` are not suppressed by the set WEBM. Runtime composition is therefore synthesized Set WEBM plus any equipped effect-slot layers. Breaking set completion returns the same retained loadout to normal layered rendering.

Revoke preserves acquisition history. F2 must fail closed when staff attempts to revoke a variant that is currently equipped; unequip is required first so revoke never performs an implicit avatar mutation.

## F3-SESSION authority
`PNR-WARD/F3-SESSION` owns one deterministic wearable-choice opportunity per canonical open `visitId`. F3 never grants ownership and never redefines F0/F1/F2 state; it snapshots eligible F2 ownership/loadout references, persists exactly three candidate variant IDs, and applies one confirmed candidate through the F2 loadout authority.

### Candidate set
For policy version `WARD_SESSION_V1`, Core considers ACTIVE, currently owned, non-revoked wearable variants whose own canonical slot is not already occupied by that same variant. It ranks candidates deterministically from `visitId + studentProfileId + policyVersion + variantId` and persists the first three distinct variants. Clients never randomize locally. If fewer than three eligible variants exist, F3 fails closed with no candidate set persisted.

A persisted candidate set is immutable for that visit except for the one selection transition. Reloads, TOS and TV must observe the same candidate IDs and order even if later inventory reads would rank differently.

### Selection
Confirming a candidate replaces only that candidate variant's canonical slot and preserves the other seven F2 slots. Confirmation requires the same open visit, unchanged loadout version since candidate creation, and a candidate that remains ACTIVE, owned and non-revoked. The selection commits once with idempotency; a different second selection for the same visit is rejected.

F2 render rules remain authoritative after selection, including Set WEBM replacing only the five STANDARD slots while AURA_BACK, AURA_GROUND and PATH_MARK continue to compose.

### Surfaces
TOS is the mutation surface: after successful House check-in it opens/resumes the visit candidate set and lets the learner choose one of three under the authenticated staff session. Pinoria TV is read-only and projects the same persisted candidate set/selection state; TV never creates, reranks or confirms choices.


## F5-PERSONAL-WARD-BO authority (Founder-approved 2026-10-03)
F5 generalizes the existing F2 learner Ward into one `PinoriaSelf`-keyed Personal Ward for BO operators. Student and Staff are role projections over the same Self; a dual-role Person must never receive two Ward identities.

Phase 1 is BO-only and ends at canonical ownership + setup state. TV/House projection, Pinoria World projection, learner self-service/TOS Ward editing, onboarding ceremony, Companion species/eggs/progression/activation, and gameplay reward execution are explicitly outside this packet.

The Ward contains two equip domains:
- Character wearable variants using the existing eight visual slots.
- Accessories/Relics using exactly eight dedicated slots `RELIC_1..RELIC_8`; Relic state must not be encoded in Character visual slots.

BO may browse the subject's full active Ward collection with quick filters by canonical item type. Grant changes ownership only and never auto-equips. Revoke is history-preserving and must fail closed while the item is equipped. A previously revoked item returns only through an explicit Restore command; Restore preserves lineage and is not a silent fresh grant.

F5 replaces the old grouped learner BO permissions for the new neutral surface with five independent actor-neutral permissions:
- `pinoria.ward.subject.view`
- `pinoria.ward.subject.equip`
- `pinoria.ward.subject.unequip`
- `pinoria.ward.subject.grant`
- `pinoria.ward.subject.revoke`

Filling an empty eligible slot requires only EQUIP. Clearing an occupied slot requires only UNEQUIP. Replacing A with B requires both UNEQUIP and EQUIP. GRANT and REVOKE never imply equip authority. Staff identity, learner identity, route, UI visibility or browser-supplied subject type never establish permission.

`Save Ward setup` commits only equip state, not ownership changes. It must use optimistic concurrency and commit Character + Relic typed loadouts atomically or fail without a half-saved Ward. Existing learner endpoints may remain compatibility adapters while the `PinoriaSelf`-keyed BO contract becomes canonical for F5.
