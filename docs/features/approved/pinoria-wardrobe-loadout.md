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

## PAP-2935 — Close Eye authoring (Founder approval 2026-12-19)

PNR-WARD extends canonical S2 FACE Item only. `closeEyeAsset` is an optional
second validated private PNG/WebP asset; it shares the Default canvas size,
calibration, transform and item identity. Core owns both media references in
the same immutable `pinoria_item_revisions.snapshot_json`. No schema migration,
new item, grant, permission, or SET member/storage is introduced.

- Create accepts an optional pair; PATCH omission preserves the current draft
  pair only when Default asset identity is unchanged and slot is FACE. Explicit
  null clears it. Changing Default or slot without a new pair clears the old
  alternate, rather than silently animating mismatched artwork.
- Existing upload provenance and private Founder HO view/manage authorization
  apply. Validate actual stored hashes and equal PNG/WebP canvas headers for
  paired media at create, update and publish. Header checks are not full pixel
  decoding; clients must decode before showing the alternate, falling back to
  Default on failure. The private `close-eye-media` and
  `draft-close-eye-media` routes mirror existing effective/pending media scope.
- Publish, CAS, command replay and audit remain one existing transaction. A
  published pair stays effective while a replacement/clear is pending. Old
  records omit the optional field in the effective projection; no backfill.
- Foundation review F1–F7: same canonical Item; same private Founder permission
  and actor; same draft/publish lifecycle; same revision CAS and idempotency;
  same atomic revision/receipt/audit; no new policy; invalid pairs fail 400,
  missing media 404 and stale revisions 409. Staging only; no production action.
- This authoring packet does not change strict v1 TV frame descriptors or
  published gift/loadout projection. A separate opt-in transport revision and
  protected consumer media access are required before live blink is enabled.
  The shared renderer has Lean and Aura modes; BACK Wing is part of Lean,
  AURA_BACK/AURA_GROUND are independent effects. The future valid full-avatar
  SET WebM replaces all layered wearables and authored wing/blink, not just
  STANDARD slots. Current SET has no video asset; no playback/storage is
  authorized in this packet.


## PAP-2936 - Opt-in TV avatar v2 (Staging candidate)

The existing PNR-WARD Self snapshot and exact Center QA active-presence TV
viewer authority remain unchanged. v1 descriptors/media stay strict and
unchanged. v2 uses separate read-only frame and media paths; the descriptor
contains only contractVersion=2, an opaque fingerprint, the unchanged layers
and closeEyeAvailable. A media request selects exact fingerprint, slot and
DEFAULT or CLOSE_EYE (FACE only). No caller-supplied item or R2 key.

The FACE alternate derives from the **current effective Published** Item pair
only when its Default key, SHA and MIME match the frozen visible worn FACE
snapshot (base slot or active SET member). Never use pending drafts, hidden
base slots, or a mismatched replacement Default. This permits a blink-only
published revision to animate existing matching worn assets without re-equip
or geometry changes; a nonmatching Default remains open. v2 fingerprint binds
both the original stable frame and the optional alternate identity. Verify
stable reads before returning the descriptor; every media read rechecks exact
active presence, permissions, fingerprint and stored byte provenance/hash
before and after R2. A failed optional decode uses the existing Default.
No new authorization grant, schema, data writes, SET WebM or Production.
Foundation review: existing canonical Self/Item, permission and actor remain;
read-only stable revision, exact scope, no new policy, and existing 400/403/404
failure boundaries. Activation and gift path parity are separate integration
and QA steps; the v1 reader stays unchanged.

## Current S2/S4/S5/S6 authority ? PAP-1484 / PAP-1097, 2026-11-05

This amendment supersedes Variant/WEBM, derived equipped-Set completion,
Set-to-Slots, and revoke-denied product wording below **for greenfield canonical
Self + Item**. It does not rewrite historical runtime or authorize Wish/Shop/World
changes. Authority: latest Founder instruction, PAP-1123/PAP-1484; Founder explicitly
confirms S6 visual approval PAP-1312 dated 2026-11-01 in the implementation request.
Older Jira descriptions still saying visual acceptance pending are historical on
that point. No remote Jira status/description was mutated in this session.

- S2 owns `pinoria_items` (`WEARABLE|ACCESSORY|SET`) and immutable
  `pinoria_item_set_members` at `published_membership_revision` (0155).
  SET has no asset of its own in this schema; freeze concrete member render
  metadata and acquisition provenance rather than inventing a WEBM asset.
- S4 owns concrete Self?Item ownership (0162). SET itself is never granted.
- S5 owns all eight independent personal slots (0164): HAIR, FACE, OUTFIT,
  HEADWEAR, BACK, AURA_BACK, AURA_GROUND, PATH_MARK.
- S6 owns one separate persisted active canonical SET selection. Applying it
  never equips, clears or remaps the eight base slots. SaveSlots changes only
  that underlay. ClearSet reveals the exact saved underlay. The approved visual
  is an opaque topmost full portrait 9:16 composition; effective READY must
  derive from the visible composition, never just a hidden base.
- Normal ApplySet requires a published valid SET and every published concrete
  member ACTIVE owned. Return the complete missing-owned list without writing.
- First eligible Starter must grant missing published members and activate in
  one atomic canonical ownership/Set command, preserving the base slots. No
  separate onboarding ledger or normal-apply implicit grant is authorized.
- Revoking an active member must atomically clear the Set and any matching base
  equipped slot, preserve other slots, and report the effective READY impact.

### Local delivery boundary

PAP-1484 now implements real ApplySet/ClearSet/read services and registered private
BO transport via the existing worker BO dispatch. Routes are GET
`pinoria/selfs/:selfId/set` and POST `pinoria/selfs/:selfId/set/apply|clear`.
Explicit Center, BO entitlement and canonical `pinoria.self.loadout.view/manage`
permissions are required. Both command versions are mandatory; missing ownership
returns all missing Item IDs with no writes. Replay matches actor, Self and the
request fingerprint (including Center in transport). Selection preserves all slots.
S4 revoke composes ClearSet before Self/ownership transition in the same batch,
retains the SQL fail-closed guard and reports clearedSet plus resulting base READY.
GET derives visible READY from the frozen Set composition, or base when cleared.
The same authorized GET also returns `eligibleSets` read-only: only current
published Set revisions whose complete concrete members are ACTIVE owned by
this Self, sorted by display name and ID. Each option exposes Set ID/name,
published membership revision and member count; no media URLs, implicit grants,
or separate unverified catalog endpoint. ApplySet still rechecks eligibility
transactionally, and the list may become stale before the command.
0169 is unchanged and remains not applied to shared Staging by this work.

**Starter remains unavailable** (`starterAvailable: false`; no Starter route).
S4 currently admits one member per receipt and advances Self CAS per command.
A first-Starter batch must introduce bounded first-use admission, compose all
missing-member S4 receipts/events/provenance with a single Self CAS and Set
activation, and test competing starters and stale rollback. That composition has
not been implemented or validated; independent grants would permit partial state.
The feature remains PARTIAL; this delivery does not claim complete S6 acceptance.

### Persistence protocol and foundations F1?F7

1. **F1 / identity:** Core Pinoria remains sole owner. UUIDv7 receipt IDs,
   canonical Self/Item IDs and immutable S2 revision FKs; no new Item owner.
2. **F2 / access:** BO handlers resolve the actor,
   authorize BO + registered `pinoria.self.loadout.view/manage` against explicit
   Center, and use the existing Self Center-eligibility proof before read/replay
   and mutation. Starter additionally needs canonical ownership-grant authority.
   SQL guards complement the registered BO authorization boundary.
3. **F3 / time:** keep a cleared header with monotonic independent Set `version`;
   do not reset/delete it. Receipts also capture expected Self version. Preserve
   historical membership, member revisions, acquisition and render snapshots
   after catalog unpublish/republish. Future projection must evaluate effective
   composition from this snapshot and current entitlement, not current membership.
4. **F4 / atomicity:** the writer batches header initialization if absent,
   canonical audit, receipt, state transition, and any ownership/slot effects.
   Receipt insertion and state update both enforce CAS/eligibility. The SQL view
   yields only full active ownership; state update rechecks the exact ordered
   snapshot. Set CAS is separate from S5 slot CAS, so SaveSlots preserves it.
   Receipt uniqueness is scoped idempotency admission; application replay must
   compare Self, actor, request fingerprint and return the saved result. The
   database alone does not implement HTTP idempotent replay.
5. **F5 / audit:** receipt requires matching canonical successful audit actor,
   subject, action and request. State transition automatically appends immutable
   history linked to that receipt; receipt freezes the after snapshot and event
   freezes the before snapshot. Failure must roll back the entire batch.
6. **F6 / classification:** separate Set, complete ownership, slot preservation,
   CAS and audit are INVARIANT; grant/apply/clear/revoke are OPERATIONAL_DECISION.
   No new editable POLICY or DEPLOYMENT_CONFIG is introduced.
7. **F7 / failure:** storage rejects invalid/unpublished/incompletely owned Sets,
   forged provenance, stale versions and dangling member revoke. S4 batches clear before ownership transition; the guard still rejects any
   writer attempting an uncomposed revoke. Storage conflicts map to 409.

### Validation and remaining delivery

Node 24 `--experimental-transform-types` with an extension resolver exercises
actual 0148/0154/0155/0162/0164/0169 SQL with synthetic populated native SQLite,
existing S4/S5 services and D1 batch harness. This is **not** a populated actual
Staging clone, migration admission, authenticated E2E, or remote CI evidence.
No applied migration, shared D1, production state or deployment was changed.
Do not ship the foundation as complete S6: complete atomic Starter and authenticated worker E2E, rehearse exact bytes on
an authorized isolated populated clone, and obtain normal repository admission.
MIG-0169 reservation: PAP-1499. Predecessor 0168 exists in local origin/main
`fde1d5392483d807cff815d3861a32507f8a9e5c`; shared application is Founder-reported,
not independently read back by these offline tests.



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

## PAP-3181 - Automatic Person Avatar readiness (Founder approved 2026-12-31)

Staging pilot of the PAP-1974 Starter Set capability. On successful Center learner
intake or Staff registration approval, an eligible active canonical Person with an
untouched Self (or no Self) receives the existing published gender-selected Starter
using its immutable catalog key and current membership revision. MALE selects
starter-v001-khoi-dau-pinoria, FEMALE selects starter-v001-basic-nu. Unknown gender
is held for confirmation; never infer from name. Parent-only and guest Persons do
not qualify. Do not rewrite archived or legacy characters, any prior Starter
receipt, an existing loadout, active Set or item ownership. A missing catalog is
an observable gap, not a reason to select a different set.

The initiating authorized operation supplies the audit actor and explicit Center.
There is no new public grant route or permission bypass; no support-session
automation. Reuse the canonical atomic create-with-Starter or late-claim writer
including published revision, lifetime receipt, ownership, equip, audit and CAS.
A later active Center role assignment, explicit Staff identity reconciliation or confirmed Learner gender also retries bootstrap. A failed secondary operation cannot roll back the committed intake, approval or
check-in. Arrival recovery runs after the source commit through worker waitUntil
and reads the exact recorded Visit or returned Staff session. A subsequent
eligible lifecycle event may retry; concurrent claims converge under the existing
storage constraints. Never replay or edit attendance history.

The existing Staging maintenance cron provides a daily read-only aggregate
readiness audit at 08:00 ICT; report Center and actor category counts for missing
Self, archived Self, missing gender/catalog, missing Starter and incomplete
customized Avatar. No PII, background grants, new migrations or Production write.
The pilot requires exact-head CI, guarded Staging delivery and multi-Center
authenticated verification before acceptance.
